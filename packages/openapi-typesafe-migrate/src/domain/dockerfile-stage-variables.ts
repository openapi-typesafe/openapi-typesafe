import { fromParts } from "./dockerfile-entrypoints.js";
import type { DockerInstruction } from "./dockerfile-instructions.js";
import { NameChains, namesIn } from "./dockerfile-name-chains.js";
import { type DockerVariable, dockerVariables } from "./dockerfile-variables.js";

/**
 * The `ARG` and `ENV` variables that reach each instruction of a Dockerfile: its own stage's
 * sets before it, the `ENV` of the stages it starts from (`FROM base`), and, for a name an `ARG`
 * of the stage declares, the default set before the first `FROM`. A set after the instruction,
 * or in a stage that is not one it starts from, does not reach it (`ENV PATH` after a `RUN`, in
 * another stage). Each name has the last set before the place, and a value that names a
 * variable (`ENV PATH=/app/bin:$PATH`) brings the set of that name before it. An `ARG` value is
 * a default that `--build-arg` or compose `args` may replace, so it is open, as the shell reads
 * `${FLAGS:-default}`. A name is looked up only where an instruction names it, each stage's last
 * `ENV` of a name is found once, and a chain of sets that each add to the one before is read as
 * one set of each kind (dockerfile-name-chains.ts), so a long chain of stages stays linear.
 */

/** A variable's value as the instruction reads it; open where the build may give another. */
export interface ReachingVariable {
  readonly name: string;
  readonly value: string;
  readonly isOpen?: boolean;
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
const IMAGE_NAME_RE = /^(?:(?:docker\.io\/)?library\/)?([^:@/]+)(?::[^@/]*)?(?:@\S*)?$/;

/** Whether an image is one the tool knows sets no other names. */
function isKnownImage(image: string): boolean {
  const [, name] = IMAGE_NAME_RE.exec(image) ?? [];
  return name !== undefined && KNOWN_IMAGES.has(name);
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
  readonly isOpen: boolean;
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

/** The `ARG` and `ENV` sets of a Dockerfile, by stage, read where instructions use them. */
export class StageVariables {
  private readonly stages: VariableStage[] = [];
  private readonly global = new Map<string, PlacedSet[]>();
  private readonly places = new Map<DockerInstruction, Place>();
  private readonly named = new Map<string, number>();
  /** The last `ENV` of a name at the end of each stage, through its bases; null for none. */
  private readonly finals = new Map<string, PlacedSet | null>();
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
    this.stages.push({ base, isKnownChain, own: new Map(), env: new Map(), declared });
  }

  private addSets(instruction: DockerInstruction, at: number, escapeMark: string): void {
    const stage = this.stages.length - 1;
    const owner = this.stages[stage];
    const isOpen = instruction.keyword === ARG;
    for (const name of isOpen ? declaredNames(instruction.text.text) : []) {
      owner?.declared.set(name, owner.declared.get(name) ?? at);
    }
    for (const variable of dockerVariables([instruction], escapeMark)) {
      const set = { name: variable.name, text: variable.value.text, variable, stage, at, isOpen };
      added(owner?.own ?? this.global, set);
      if (!isOpen && owner !== undefined) {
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
        found.set(one, {
          name: one.name,
          value: one.text,
          ...(one.isOpen ? { isOpen: true } : {}),
        });
        const others = namesIn(one.text).filter((name) => name !== one.name);
        pending.push(...others.map((name) => ({ name, place: one })));
      }
    }
    const reached = new Set([...found.values()].map(({ name }) => name));
    const unset = [...names].filter((name) => !reached.has(name) && this.isUnset(name, place));
    return [...found.values(), ...unset.map((name) => ({ name, value: "" }))];
  }

  /** Whether no image and no build argument may give a name a set does not reach. */
  private isUnset(name: string, { stage, at }: Place): boolean {
    const owner = this.stages[stage];
    const declaredAt = owner?.declared.get(name);
    const isDeclared = declaredAt !== undefined && declaredAt < at;
    return owner?.isKnownChain === true && !RUNTIME_NAMES.has(name) && !isDeclared;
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
    const own = lastBefore(owner.own.get(name), at) ?? this.finalOf(owner.base, name);
    const declaredAt = owner.declared.get(name);
    const isDeclared = declaredAt !== undefined && declaredAt < at;
    return own ?? (isDeclared ? this.global.get(name)?.at(-1) : undefined);
  }

  /** The last `ENV` of a name that a stage ends with, through its bases. */
  private finalOf(stage: number, name: string): PlacedSet | undefined {
    const walked: string[] = [];
    let result: PlacedSet | null | undefined;
    for (let current = stage; current !== GLOBAL && result === undefined; ) {
      const key = `${current}\n${name}`;
      const owner = this.stages[current];
      // A stage read before gives its answer, null included: the walk stops there.
      result = this.finals.has(key) ? this.finals.get(key) : owner?.env.get(name)?.at(-1);
      walked.push(key);
      current = owner?.base ?? GLOBAL;
    }
    const final = result ?? null;
    for (const key of walked) {
      this.finals.set(key, final);
    }
    return final ?? undefined;
  }
}
