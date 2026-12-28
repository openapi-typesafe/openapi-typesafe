import { appendAll } from "./list-append.js";
import type { ChainPrograms } from "./make-chain-programs.js";
import type { MakeAlternatives, MakeSegment } from "./make-chains.js";
import type { MakeAssignment, MakeLines } from "./make-lines.js";
import type { MakeTargets } from "./make-rules.js";
import type { MakeValues } from "./make-values.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";

/**
 * Which program a value of a Makefile variable runs. Its parts are joined as make joins them, so
 * the first command of the value can start in one assignment and go on in the next (`G := npx`,
 * then `G += openapi-typescript`). A reference to a variable at the start (`GEN := $(OAT)`) runs
 * what that variable holds: where make reads the assignment for an immediate one (`:=`), where
 * the value is used for a recursive one (`=`).
 */

/**
 * A reference to one variable, as a whole word: `$(NAME)`, `${NAME}`, or `$N` for a variable whose
 * name is one letter, as make reads a `$` before any other character.
 */
const VARIABLE_REFERENCE_RE =
  /^\$(?:\(([A-Za-z_][A-Za-z0-9_.-]*)\)|\{([A-Za-z_][A-Za-z0-9_.-]*)\}|([A-Za-z_]))$/;
/** `@`, `-` and `+` before a recipe line: silent, ignore errors, always run. */
const RECIPE_PREFIX_RE = /^[@+-]+/;

/** A word of a recipe line without the prefix characters that make reads (above). */
const withoutPrefixCharacters = (written: string): string => written.replace(RECIPE_PREFIX_RE, "");
/** A make expansion at the start of a word: a reference or a function call such as `$(or …)`. */
const COMPUTED_RE = /^\$[({]/;
/** The operators that expand their value where make reads the assignment. */
export const IMMEDIATE_OPERATORS: ReadonlySet<string> = new Set([":=", "::=", ":::="]);

/** The variable that `written` references as a whole, after the recipe prefix, or undefined. */
export function referencedName(written: string): string | undefined {
  const match = VARIABLE_REFERENCE_RE.exec(withoutPrefixCharacters(written.trim()));
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3]);
}

/**
 * Whether a word starts with a make expansion that is not a plain reference (`$(or $(GEN),npx
 * openapi-typescript)`, `$(shell …)`): make computes the program, which may be the generator.
 */
export const isComputed = (written: string): boolean =>
  COMPUTED_RE.test(withoutPrefixCharacters(written.trim()));

/** What a Makefile's values are read with: the file, its assignments and their commands. */
export interface MakeReading {
  readonly text: string;
  readonly lines: MakeLines;
  readonly assignments: readonly MakeAssignment[];
  /** The furthest value end up to each assignment (`valueReach`). */
  readonly reach: readonly number[];
  /** The commands that start in the value of each assignment, by its index, in order. */
  readonly pieces: ReadonlyMap<number, readonly ShellCommand[]>;
  /**
   * The words of each assignment's value as arguments, by its index, in order: those of its
   * commands and of the command lines in its make functions (`$(if $(CI),-it)`).
   */
  readonly words: ReadonlyMap<number, ShellCommand>;
  readonly values: MakeValues;
  readonly targets: MakeTargets;
  /** What each value runs, read once (make-chain-programs.ts). */
  readonly programs: ChainPrograms;
  /** The lookup of each place, by its key (`lookupAt`). */
  readonly lookups: Map<string, ValueLookup>;
}

/** The values of a variable, by its name, in one place of the file. */
export type ValueLookup = (name: string) => MakeAlternatives;

/** The commands of the parts of a value, the last command of a part going on in the next. */
export function joinedCommands(
  segments: readonly MakeSegment[],
  { pieces, words }: Pick<MakeReading, "pieces" | "words">,
): ShellCommand[] {
  // A command of a piece stays the same object while nothing joins it (callers know commands by
  // identity); the last one is copied once when a part joins it, then grows in place: a copy per
  // part would cost the square of the parts.
  const joined: ShellCommand[] = [];
  let growing: ShellWord[] | undefined;
  for (const segment of segments) {
    if (segment.kind !== "piece") {
      continue;
    }
    if (joined.length === 0) {
      appendAll(joined, pieces.get(segment.index) ?? []);
    } else {
      growing ??= [...(joined.at(-1) as ShellCommand)];
      appendAll(growing, words.get(segment.index) ?? []);
      joined[joined.length - 1] = growing;
    }
  }
  return joined;
}

/** Whether a part of a value has words: a value from outside or a computed one may have any. */
export const hasWords = (segment: MakeSegment, pieces: MakeReading["pieces"]): boolean =>
  segment.kind !== "piece" || (pieces.get(segment.index) ?? []).length > 0;

/**
 * The furthest value end of the assignments up to each index: the assignments are in order of
 * their starts, and a value holds those that eval text in it defines, so an assignment before
 * index `i` can hold an offset only while this reach is past it.
 */
export function valueReach(assignments: readonly MakeAssignment[]): number[] {
  let reach = -1;
  return assignments.map(({ valueEnd }) => {
    reach = Math.max(reach, valueEnd);
    return reach;
  });
}

/** The index of the last assignment whose value starts at or before `offset`, or -1. */
function lastStartedAt(assignments: readonly MakeAssignment[], offset: number): number {
  let low = 0;
  let high = assignments.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((assignments[middle] as MakeAssignment).valueStart <= offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

/**
 * The index of the innermost assignment whose value holds `offset`, or -1: a binary search, then
 * a walk back that the reach stops as soon as no earlier value can hold it. A filter over all
 * assignments at each offset would make the work grow with the square of the file.
 */
function assignmentAt({ assignments, reach }: MakeReading, offset: number): number {
  for (let index = lastStartedAt(assignments, offset); index >= 0; index--) {
    if ((reach[index] as number) <= offset) {
      return -1;
    }
    if (offset < (assignments[index] as MakeAssignment).valueEnd) {
      return index;
    }
  }
  return -1;
}

/** Where the names at an offset are looked up: before an immediate assignment, or for targets. */
type LookupPlace =
  | { readonly kind: "before"; readonly index: number }
  | { readonly kind: "targets"; readonly targets: readonly string[] | undefined };

const IMMEDIATE_KEY = "#";
const FINAL_KEY = "";

function lookupPlace(reading: MakeReading, offset: number): LookupPlace {
  const index = assignmentAt(reading, offset);
  const assignment = reading.assignments[index];
  if (assignment !== undefined && IMMEDIATE_OPERATORS.has(assignment.operator)) {
    return { kind: "before", index };
  }
  const targets =
    assignment === undefined ? reading.targets.recipeTargets(offset) : assignment.targets;
  return { kind: "targets", targets };
}

/**
 * A key of the values `lookupAt` gives where `offset` is: two offsets with one key see the same
 * values, so a reader reads a name once for all of them (make-value-ranges.ts `KnownTexts`), not
 * once for each recipe line that uses it.
 */
export function lookupKeyAt(reading: MakeReading, offset: number): string {
  const place = lookupPlace(reading, offset);
  if (place.kind === "before") {
    return `${IMMEDIATE_KEY}${place.index}`;
  }
  return place.targets === undefined ? FINAL_KEY : JSON.stringify(place.targets);
}

/**
 * The values of the variables where `offset` is: in a recipe, those of its targets; in the value
 * of an immediate assignment, those where make reads it; in the value of another assignment for
 * some targets, those of the targets; elsewhere those of the whole file. Offsets with one key get
 * the same function, so the walks that remember what a value runs by its lookup
 * (make-chain-programs.ts) read a value once for all the uses that see it.
 */
export function lookupAt(reading: MakeReading, offset: number): ValueLookup {
  const key = lookupKeyAt(reading, offset);
  const known = reading.lookups.get(key);
  if (known !== undefined) {
    return known;
  }
  const { values } = reading;
  const place = lookupPlace(reading, offset);
  const { targets } = place.kind === "targets" ? place : { targets: undefined };
  const lookup: ValueLookup =
    place.kind === "before"
      ? (name) => values.before(place.index, name)
      : targets === undefined
        ? values.final
        : (name) => values.inTargets(targets, name);
  reading.lookups.set(key, lookup);
  return lookup;
}

/** Whether `offset` is in the value of a recursive assignment, which make expands at a use. */
export function isDeferredAt(reading: MakeReading, offset: number): boolean {
  const assignment = reading.assignments[assignmentAt(reading, offset)];
  return assignment !== undefined && !IMMEDIATE_OPERATORS.has(assignment.operator);
}

/**
 * A key of the values that references at `offset` read of `names`: two offsets with one key
 * read the same values of them. A place before an immediate assignment is a key of its own.
 */
export function namesKeyAt(reading: MakeReading, offset: number, names: readonly string[]) {
  const place = lookupPlace(reading, offset);
  if (place.kind === "before") {
    return `${IMMEDIATE_KEY}${place.index}`;
  }
  const lookup = lookupAt(reading, offset);
  return JSON.stringify(names.map((name) => lookup(name).map(({ segments }) => segments)));
}
