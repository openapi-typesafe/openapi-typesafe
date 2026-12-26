import type { PlacedAssignment } from "./appended-assignments.js";
import type { CommandReader } from "./command-readers.js";
import {
  type FileVariables,
  OUTSIDE_VALUE,
  type ReachingSets,
  type VariableReference,
} from "./file-variables.js";
import { JoinedValues, type OutsideValue } from "./joined-values.js";
import type { ShellWord } from "./shell-word-parts.js";

/** A whole word that expands one shell variable: `$NAME`, `${NAME}`, also in double quotes. */
const SHELL_VARIABLE_RE = /^"?\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})"?$/;

/** The variable that `text` expands as a whole, or undefined. */
export function expandedName(text: string): string | undefined {
  const match = SHELL_VARIABLE_RE.exec(text);
  return match === null ? undefined : (match[1] ?? match[2]);
}

/**
 * Where the sets of a text reach, and the value texts that the files it sources give, by the
 * offsets below OUTSIDE_VALUE that stand for them (shell-policy/sourced-scripts.ts).
 */
export interface TextReach {
  readonly reaching: ReachingSets;
  readonly sourcedValues?: ReadonlyMap<number, string>;
  /** Whether a text read before this one's commands (sourced, earlier) leaves a value of IFS. */
  readonly isSplitOutside?: boolean;
}

/** What the variables of a text are read with: where its sets reach, and the outside values. */
export interface ReachContext extends TextReach {
  readonly reader: CommandReader;
  /** The variables from outside the text: its file's. */
  readonly outside: FileVariables;
}

/** The sets that reach a use, split into the text's own and whether the outside value does. */
interface ReachedSets {
  readonly own: readonly number[];
  readonly hasOutside: boolean;
}

/**
 * The sets that reach a word: null for a word that expands no single variable, which the text
 * does not read, and undefined where code the tool does not read may give the value.
 */
function reachedAt(reaching: ReachingSets, word: ShellWord): ReachedSets | undefined | null {
  const name = expandedName(word.raw);
  const sets = name === undefined ? null : reaching(name, word.start);
  if (sets === undefined || sets === null) {
    return sets;
  }
  const own = sets.filter((offset) => offset !== OUTSIDE_VALUE);
  return { own, hasOutside: own.length < sets.length };
}

/** The reference of the text's own values at a use: one alternative each, or open. */
export function ownReference(
  written: string,
  values: readonly (string | undefined)[] | undefined,
  reader: CommandReader,
): VariableReference {
  if (values === undefined || values.includes(undefined)) {
    return { written, value: "", reader, open: "parameter" };
  }
  const known = values as readonly string[];
  return { written, value: known.join(" "), alternatives: known, reader };
}

/**
 * The variables of a text at each use, from the sets of it that reach the use
 * (shell-policy/variable-reach.ts): their values, and the value from outside the text where it
 * reaches too. A use that code the tool does not read may give is open. A program word keeps
 * every value of its name (`all`).
 */
export function reachedVariables(
  all: FileVariables,
  placed: readonly PlacedAssignment[],
  context: ReachContext,
): FileVariables {
  const { reaching, reader, outside } = context;
  const placedAt = new Map(placed.map(({ assignment }) => [assignment.word.start, assignment]));
  // A sourced file's values get their offsets when a use first reads them: look them up then.
  const valueAt = (offset: number) =>
    placedAt.get(offset)?.value ?? context.sourcedValues?.get(offset);
  // A value that joins references is read with the values its references have there.
  const nameAt = (offset: number) => placedAt.get(offset)?.name;
  const joined = new JoinedValues(reaching, valueAt, outsideValue(outside), nameAt);
  return {
    programAt: (program) => all.programAt(program),
    referenceAt: (word) => {
      const reached = reachedAt(reaching, word);
      if (reached === null) {
        return outside.referenceAt(word);
      }
      const values = reached?.own.map((offset) => joined.at(offset));
      const own = ownReference(word.raw, values, reader);
      if (reached === undefined || own.open !== undefined || !reached.hasOutside) {
        return own;
      }
      return withOutside(values?.length === 0 ? undefined : own, outside.referenceAt(word));
    },
    singleValueAt: (word) => {
      const reached = reachedAt(reaching, word);
      if (reached === null || (reached?.own.length === 0 && reached.hasOutside)) {
        return outside.singleValueAt?.(word);
      }
      // A sourced file's set is not one of the text's, whose single values `all` knows.
      const isSourced = reached?.own.some((offset) => offset < OUTSIDE_VALUE) === true;
      return reached === undefined || reached.hasOutside || isSourced
        ? undefined
        : all.singleValueAt?.(word);
    },
  };
}

/** The value a name has from outside the text, read as a use of `$NAME` there reads it. */
const outsideValue =
  (outside: FileVariables): OutsideValue =>
  (name, offset) => {
    const raw = `$${name}`;
    const from = outside.referenceAt({ start: offset, end: offset, value: raw, raw });
    return from === undefined || from.open !== undefined ? undefined : from.value;
  };

/**
 * The value of a use that the text's sets or the value from outside may give: unknown when the
 * outside value is, and open as the outside value is.
 */
export function withOutside(
  own: VariableReference | undefined,
  from: VariableReference | undefined,
): VariableReference | undefined {
  if (own === undefined || from === undefined) {
    return own === undefined ? from : { ...own, open: "parameter" };
  }
  const alternatives = [
    ...(own.alternatives ?? [own.value]),
    ...(from.alternatives ?? [from.value]),
  ];
  return { ...from, written: own.written, value: `${own.value} ${from.value}`, alternatives };
}

/**
 * Whether a sourced file's set reaches a use (`. ./lib.sh` that sets `CMD`, then `$CMD`): the
 * text's own sets of the name are its definitions, which `all` reads; a sourced value is not.
 */
export function isSourcedAt(reaching: ReachingSets, word: ShellWord): boolean {
  const reached = reachedAt(reaching, word);
  return reached?.own.some((offset) => offset < OUTSIDE_VALUE) === true;
}
