import { fromParts } from "./dockerfile-entrypoints.js";
import type { DockerInstruction } from "./dockerfile-instructions.js";
import { type DockerVariable, dockerVariables } from "./dockerfile-variables.js";

/**
 * The `ARG` and `ENV` variables that reach each instruction of a Dockerfile: its own stage's
 * sets before it, the `ENV` of the stages it starts from (`FROM base`), and those set before the
 * first `FROM`. A set after the instruction, or in a stage that is not one it starts from, does
 * not reach it (`ENV PATH` after a `RUN`, in another stage). Each name has the last set before
 * the place, and a value that names a variable (`ENV PATH=/app/bin:$PATH`) brings the set of
 * that name before it. A name is looked up only where an instruction names it, and each stage's
 * last `ENV` of a name is found once, so a long chain of stages stays linear.
 */

/** A variable's value as the instruction reads it. */
export interface ReachingVariable {
  readonly name: string;
  readonly value: string;
}

const FROM = "FROM";
const ENV = "ENV";
const ARG = "ARG";
/** The variable a search for a program reads, which no text of the instruction names. */
const PATH_NAME = "PATH";
const REFERENCE_RE = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
/**
 * How many sets of one name an instruction reads through values that name it; past them the
 * value is text the tool does not read, so a chain of many stages that each add to PATH stays
 * linear.
 */
const MAX_NAME_SETS = 16;
/** A value the tool does not read: an expansion, which leaves the name open. */
const UNREAD_VALUE = "$(…)";
/** The place of the sets before the first `FROM`. */
const GLOBAL = -1;

/** A set of a variable, at its index among the instructions. */
interface PlacedSet {
  readonly variable: DockerVariable;
  readonly stage: number;
  readonly at: number;
}

/** One stage: the stage it starts from, by index, or -1; its sets, and its `ENV` sets. */
interface VariableStage {
  readonly base: number;
  readonly own: Map<string, PlacedSet[]>;
  readonly env: Map<string, PlacedSet[]>;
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

/** The names that `$NAME` and `${NAME}` of a text name. */
const namesIn = (text: string): string[] =>
  [...text.matchAll(REFERENCE_RE)].map((match) => match[1] ?? "");

/** The `ARG` and `ENV` sets of a Dockerfile, by stage, read where instructions use them. */
export class StageVariables {
  private readonly stages: VariableStage[] = [];
  private readonly global = new Map<string, PlacedSet[]>();
  private readonly places = new Map<DockerInstruction, Place>();
  private readonly named = new Map<string, number>();
  /** The last `ENV` of a name at the end of each stage, through its bases; null for none. */
  private readonly finals = new Map<string, PlacedSet | null>();

  constructor(instructions: readonly DockerInstruction[], escapeMark: string) {
    instructions.forEach((instruction, at) => {
      const { keyword } = instruction;
      const stage = this.stages.length - 1;
      if (keyword === FROM && !instruction.isTriggered) {
        this.addStage(instruction);
      } else if (keyword === ENV || keyword === ARG) {
        for (const variable of dockerVariables([instruction], escapeMark)) {
          const set = { variable, stage, at };
          const owner = this.stages[stage];
          added(owner?.own ?? this.global, set);
          if (keyword === ENV && owner !== undefined) {
            added(owner.env, set);
          }
        }
      } else {
        this.places.set(instruction, { stage, at });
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
    this.stages.push({ base, own: new Map(), env: new Map() });
  }

  /**
   * The sets that reach an instruction for the names its text names, and PATH, with the sets
   * their values name in turn; undefined for an instruction no stage holds.
   */
  at(instruction: DockerInstruction): ReachingVariable[] | undefined {
    const place = this.places.get(instruction);
    if (place === undefined) {
      return undefined;
    }
    const names = new Set([PATH_NAME, ...namesIn(instruction.text.text)]);
    const found: ReachingVariable[] = [];
    const counts = new Map<string, number>();
    const pending = [...names].map((name) => ({ name, place }));
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const { name } = next;
      const count = counts.get(name) ?? 0;
      counts.set(name, count + 1);
      const set = count < MAX_NAME_SETS ? this.setBefore(name, next.place) : undefined;
      if (count === MAX_NAME_SETS) {
        found.push({ name, value: UNREAD_VALUE });
      } else if (set !== undefined) {
        const { text } = set.variable.value;
        found.push({ name, value: text });
        pending.push(...namesIn(text).map((named) => ({ name: named, place: set })));
      }
    }
    return found;
  }

  /** The last set of a name before a place: of its stage, its bases' `ENV`, or the global. */
  private setBefore(name: string, { stage, at }: Place): PlacedSet | undefined {
    const owner = this.stages[stage];
    if (owner === undefined) {
      return lastBefore(this.global.get(name), at);
    }
    return lastBefore(owner.own.get(name), at) ?? this.finalOf(owner.base, name);
  }

  /** The last `ENV` of a name that a stage ends with, through its bases, then the global. */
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
    const final = result === undefined ? (this.global.get(name)?.at(-1) ?? null) : result;
    for (const key of walked) {
      this.finals.set(key, final);
    }
    return final ?? undefined;
  }
}
