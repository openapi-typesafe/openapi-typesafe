import { fromParts } from "./dockerfile-entrypoints.js";
import type { DockerInstruction } from "./dockerfile-instructions.js";
import { NameChains, namesIn } from "./dockerfile-name-chains.js";
import { baseFinals } from "./dockerfile-stage-finals.js";
import { type DockerVariable, dockerVariables } from "./dockerfile-variables.js";
import { appendAll } from "./list-append.js";

/**
 * The `ARG` and `ENV` variables that reach each instruction of a Dockerfile: its own stage's
 * sets before it, the `ENV` of the stages it starts from (`FROM base`), and, for a name an `ARG`
 * of the stage declares, the default set before the first `FROM`. A set after the instruction,
 * or in a stage that is not one it starts from, does not reach it (`ENV PATH` after a `RUN`, in
 * another stage). Each name has the last set before the place, and a value that names a
 * variable (`ENV PATH=/app/bin:$PATH`) brings the set of that name before it. An `ARG` value is
 * read as the default build gives it, and the instruction notes the build arguments it reads
 * (`argumentsAt`): `--build-arg` or Compose `args` may replace them, which the migration names
 * in a step (ADR-048, twentieth review). A name is looked up only where an instruction names
 * it, the last `ENV` of each name a stage reads is found by one walk of the stages
 * (dockerfile-stage-finals.ts), and a chain of sets that each add to the one before is read as
 * one set of each kind (dockerfile-name-chains.ts), so a long chain of stages stays linear.
 */

/** A variable's value as the instruction reads it. */
export interface ReachingVariable {
  readonly name: string;
  readonly value: string;
  /** Whether an `ARG` default or an `ENV` sets it: every build does, perhaps to "". */
  readonly isAlwaysSet?: boolean;
}

const FROM = "FROM";
const ENV = "ENV";
const ARG = "ARG";
/** The variable a search for a program reads, which no text of the instruction names. */
const PATH_NAME = "PATH";
/**
 * The names the image or the runtime give a RUN (`PATH`, `HOME`): open in any image. Any other
 * name that no `ARG` or `ENV` of the stage chain sets is unset where every image of the chain is
 * an official one the tool knows (`node`, `library/alpine`), which sets only its own runtime
 * names; any other image (`mybase`, `myorg/base`, `$BASE`) may set it, so it is open there.
 */
const RUNTIME_NAMES: ReadonlySet<string> = new Set([
  ...["PATH", "HOME", "PWD", "OLDPWD", "HOSTNAME", "USER", "SHELL", "TERM", "UID"],
]);
/**
 * The official Docker Hub images the tool knows: each sets only its own runtime names
 * (`NODE_VERSION`, `PYTHON_VERSION`), none that a generator command reads.
 */
const KNOWN_IMAGES: ReadonlySet<string> = new Set([
  ...["scratch", "alpine", "busybox", "debian", "ubuntu", "fedora", "centos", "amazonlinux"],
  ...["rockylinux", "almalinux", "archlinux", "oraclelinux", "buildpack-deps", "bash"],
  ...["node", "python", "golang", "ruby", "php", "rust", "openjdk", "eclipse-temurin"],
  ...["amazoncorretto", "gradle", "maven", "nginx", "httpd", "caddy", "docker"],
]);
/** The registry and library prefix, and the tag or digest, around an official image name. */
const IMAGE_NAME_RE = /^(?:(?:docker\.io\/)?library\/)?([^:@/]+)(?::([^@/]*))?(?:@\S*)?$/;
/**
 * The words of the tags Docker Hub publishes for the official images: versions, release names
 * and variants (`20-alpine`, `lts-bookworm-slim`, `21-jdk-jammy`). Any other tag
 * (`node:custom`) may name an image the project builds itself, which may set any name.
 */
const TAG_WORDS: ReadonlySet<string> = new Set([
  ...["latest", "lts", "current", "stable", "alpine", "slim", "bookworm", "bullseye"],
  ...["buster", "stretch", "trixie", "jammy", "focal", "noble", "bionic", "xenial"],
  ...["jdk", "jre", "windowsservercore", "nanoserver", "ltsc", "ubi", "minimal", "edge"],
  ...["iron", "hydrogen", "gallium", "fermium", "jod", "krypton", "cli", "fpm", "zts"],
  ...["apache", "dind", "rootless", "git", "mainline", "perl", "otel", "builder", "al"],
  ...["oraclelinux", "temurin", "corretto", "graal", "rc", "beta", "alpha"],
]);
const TAG_SEPARATOR_RE = /[-._]/;
const VERSION_WORD_RE = /^v?\d+(?:[a-z]+\d*)?$/;
/** A variant and the release digits it may carry (`alpine3`, `ltsc2022`, `ubi9`, `al2023`). */
const VARIANT_WORD_RE = /^([a-z]+)\d*$/;

/** Whether a tag is one Docker Hub publishes for an official image; no tag is `latest`. */
const isPublishedTag = (tag: string | undefined): boolean =>
  tag === undefined ||
  tag
    .split(TAG_SEPARATOR_RE)
    .every(
      (word) => VERSION_WORD_RE.test(word) || TAG_WORDS.has(VARIANT_WORD_RE.exec(word)?.[1] ?? ""),
    );

/** Whether an image is one the tool knows sets no other names. */
function isKnownImage(image: string): boolean {
  const [, name, tag] = IMAGE_NAME_RE.exec(image) ?? [];
  return name !== undefined && KNOWN_IMAGES.has(name) && isPublishedTag(tag);
}
const BLANKS_RE = /\s+/;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The place of the sets before the first `FROM`, and the base of a stage of an image. */
const GLOBAL = -1;

/** A set of a variable, at its index among the instructions; an `ARG` default is open. */
interface PlacedSet {
  readonly name: string;
  readonly text: string;
  readonly variable: DockerVariable;
  readonly stage: number;
  readonly at: number;
  readonly isArgument: boolean;
}

/**
 * One stage: the stage it starts from, by index, or -1; whether every image of its chain is
 * known to the tool; its sets, its `ENV` sets and where its `ARG` declares a name with no value.
 */
interface VariableStage {
  readonly base: number;
  readonly isKnownChain: boolean;
  readonly own: Map<string, PlacedSet[]>;
  readonly env: Map<string, PlacedSet[]>;
  readonly declared: Map<string, number>;
  /** The names its instructions and sets read, which its base's last `ENV` is found for. */
  readonly read: Set<string>;
}

/** Where an instruction is: its stage, and its index. */
interface Place {
  readonly stage: number;
  readonly at: number;
}

const added = (sets: Map<string, PlacedSet[]>, set: PlacedSet): void => {
  const list = sets.get(set.variable.name) ?? [];
  list.push(set);
  sets.set(set.variable.name, list);
};

/** The last set of a list before `at`; the list is in order. */
function lastBefore(sets: readonly PlacedSet[] | undefined, at: number): PlacedSet | undefined {
  let low = 0;
  let high = sets?.length ?? 0;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((sets?.[middle]?.at ?? 0) < at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return sets?.[low - 1];
}

/** The names of the words of an `ARG` instruction with no value (`ARG FLAGS`). */
const declaredNames = (text: string): string[] =>
  text
    .split(BLANKS_RE)
    .slice(1)
    .filter((word) => NAME_RE.test(word));

/** The names an `ARG` instruction declares or sets; none for any other instruction. */
export function declaredArguments(instruction: DockerInstruction, escapeMark: string): string[] {
  if (instruction.keyword !== ARG) {
    return [];
  }
  const set = dockerVariables([instruction], escapeMark).map(({ name }) => name);
  return [...new Set([...declaredNames(instruction.text.text), ...set])];
}

/** The `ARG` and `ENV` sets of a Dockerfile, by stage, read where instructions use them. */
export class StageVariables {
  private readonly stages: VariableStage[] = [];
  private readonly global = new Map<string, PlacedSet[]>();
  private readonly places = new Map<DockerInstruction, Place>();
  private readonly named = new Map<string, number>();
  /** For each stage, the last `ENV` of each name it reads that its base ends with. */
  private finals: Map<string, PlacedSet>[] | undefined;
  private readonly arguments = new Map<DockerInstruction, readonly string[]>();
  private readonly chains = new NameChains<PlacedSet>((set) => this.setBefore(set.name, set));

  constructor(instructions: readonly DockerInstruction[], escapeMark: string) {
    instructions.forEach((instruction, at) => {
      const { keyword } = instruction;
      if (keyword === FROM && !instruction.isTriggered) {
        this.addStage(instruction);
      } else if (keyword === ENV || keyword === ARG) {
        this.addSets(instruction, at, escapeMark);
      } else {
        this.places.set(instruction, { stage: this.stages.length - 1, at });
        this.addRead([PATH_NAME, ...namesIn(instruction.text.text)]);
      }
    });
  }

  private addStage(instruction: DockerInstruction): void {
    const { image, name } = fromParts(instruction.text.text);
    const index = this.stages.length;
    const base = this.named.get(image.toLowerCase()) ?? GLOBAL;
    this.named.set(`${index}`, index);
    if (name !== undefined && !this.named.has(name)) {
      this.named.set(name, index);
    }
    const isKnownChain =
      base === GLOBAL ? isKnownImage(image) : this.stages[base]?.isKnownChain === true;
    const declared = new Map<string, number>();
    const read = new Set<string>();
    this.stages.push({ base, isKnownChain, own: new Map(), env: new Map(), declared, read });
  }

  /** Names the current stage reads. */
  private addRead(names: readonly string[]): void {
    const read = this.stages.at(-1)?.read;
    for (const name of names) {
      read?.add(name);
    }
  }

  private addSets(instruction: DockerInstruction, at: number, escapeMark: string): void {
    const stage = this.stages.length - 1;
    const owner = this.stages[stage];
    const isArgument = instruction.keyword === ARG;
    for (const name of isArgument ? declaredNames(instruction.text.text) : []) {
      owner?.declared.set(name, owner.declared.get(name) ?? at);
    }
    for (const variable of dockerVariables([instruction], escapeMark)) {
      const set = {
        name: variable.name,
        text: variable.value.text,
        variable,
        stage,
        at,
        isArgument,
      };
      this.addRead([set.name, ...namesIn(set.text)]);
      added(owner?.own ?? this.global, set);
      if (!isArgument && owner !== undefined) {
        added(owner.env, set);
      }
    }
  }

  /**
   * The sets that reach an instruction for the names its text names, and PATH, with the sets
   * their values name in turn; undefined for an instruction no stage holds. A name no set
   * reaches is empty where the stage chain holds known images only, and open elsewhere.
   */
  at(instruction: DockerInstruction): ReachingVariable[] | undefined {
    const place = this.places.get(instruction);
    if (place === undefined) {
      return undefined;
    }
    const names = new Set([PATH_NAME, ...namesIn(instruction.text.text)]);
    const found = new Map<PlacedSet, ReachingVariable>();
    const pending = [...names].map((name): { name: string; place: Place } => ({ name, place }));
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const set = this.setBefore(next.name, next.place);
      const chain = set === undefined || found.has(set) ? [] : this.chains.summaryOf(set);
      for (const one of chain.filter((each) => !found.has(each))) {
        found.set(one, { name: one.name, value: one.text, isAlwaysSet: true });
        const others = namesIn(one.text).filter((name) => name !== one.name);
        appendAll(
          pending,
          others.map((name) => ({ name, place: one })),
        );
      }
    }
    const reached = new Set([...found.values()].map(({ name }) => name));
    const missing = [...names].filter((name) => !reached.has(name));
    const arguments_ = [
      ...[...found.keys()].filter(({ isArgument }) => isArgument).map(({ name }) => name),
      ...missing.filter((name) => this.isDeclared(name, place)),
    ];
    this.arguments.set(instruction, [...new Set(arguments_)]);
    const unset = missing.filter((name) => this.isUnset(name, place));
    return [...found.values(), ...unset.map((name) => ({ name, value: "" }))];
  }

  /**
   * The build arguments (`ARG`) whose values an instruction reads, after `at` read it: the
   * default build gives each its default, and a build may give it another.
   */
  argumentsAt(instruction: DockerInstruction): readonly string[] {
    if (!this.arguments.has(instruction)) {
      this.at(instruction);
    }
    return this.arguments.get(instruction) ?? [];
  }

  /** Whether an `ARG` of the stage declares a name with no value before a place. */
  private isDeclared(name: string, { stage, at }: Place): boolean {
    const declaredAt = this.stages[stage]?.declared.get(name);
    return declaredAt !== undefined && declaredAt < at;
  }

  /**
   * Whether no image may give a name a set does not reach: a declared build argument with no
   * default is empty in the default build (ADR-048, twentieth review), as any name is.
   */
  private isUnset(name: string, place: Place): boolean {
    return this.stages[place.stage]?.isKnownChain === true && !RUNTIME_NAMES.has(name);
  }

  /**
   * The last set of a name before a place: of its stage, its bases' `ENV`, or, for a name the
   * stage's `ARG` declares, the default before the first `FROM`.
   */
  private setBefore(name: string, { stage, at }: Place): PlacedSet | undefined {
    const owner = this.stages[stage];
    if (owner === undefined) {
      return lastBefore(this.global.get(name), at);
    }
    const own = lastBefore(owner.own.get(name), at) ?? this.baseFinalOf(stage, name);
    const declaredAt = owner.declared.get(name);
    const isDeclared = declaredAt !== undefined && declaredAt < at;
    return own ?? (isDeclared ? this.global.get(name)?.at(-1) : undefined);
  }

  /** The last `ENV` of a name, which the stage reads, that the stage's base ends with. */
  private baseFinalOf(stage: number, name: string): PlacedSet | undefined {
    this.finals ??= baseFinals(
      this.stages.map(({ base, env, read }) => ({ base, read, lastEnv: lastSets(env) })),
    );
    return this.finals[stage]?.get(name);
  }
}

/** The last set of each name. */
function lastSets(sets: ReadonlyMap<string, readonly PlacedSet[]>): Map<string, PlacedSet> {
  const last = new Map<string, PlacedSet>();
  for (const [name, list] of sets) {
    const set = list.at(-1);
    if (set !== undefined) {
      last.set(name, set);
    }
  }
  return last;
}
