import { appendAll } from "../list-append.js";
import type { ShellAssignment } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import type { BuiltinReplacements } from "./builtin-replacements.js";
import type { VariableAttributes } from "./variable-attributes.js";

/**
 * The shapes of the one reading of writes (command-writes.ts), and the collector its parts
 * fill: what a command writes, known or any name.
 */

/** What a command writes, as the tool reads it: known, or any name. */
export type CommandWrites = UnknownWrites | KnownWrites;

/** A command that may write any name. */
export interface UnknownWrites {
  readonly kind: "unknown";
  /**
   * Whether a word writes it as it expands (`$(( $n = 1 ))`: the command's later words see
   * it), not what the command runs: that writes after all its words are expanded.
   */
  readonly isInWords: boolean;
}

/** What a command writes, where the tool reads it all. */
export interface KnownWrites {
  readonly kind: "known";
  /** The assignments whose values the tool reads: `NAME=value`, `export NAME=value`. */
  readonly sets: readonly ShellAssignment[];
  /** Whether the sets are of the function that runs them only (`local`). */
  readonly isLocal: boolean;
  /** The names `unset` empties. */
  readonly unsets: readonly string[];
  /** The names `local` declares with no value: empty in the function until a set. */
  readonly locals: readonly string[];
  /** The names given a value the tool does not read. */
  readonly ends: readonly string[];
  /** The functions of the text it may call, each maybe (`mapfile -C put`). */
  readonly calls: readonly string[];
  /**
   * Whether it may call any function of the text: a program the run names (`$f`) may name any
   * of them. One summary of what all of them write stands for these calls (function-effects.ts).
   */
  readonly isAnyFunctionCalled: boolean;
}

/**
 * What a program the run names (`$f`) may run, by the values its name is given: only external
 * programs (`external`), a builtin that writes variables (`builtin`), or anything (`open`).
 */
export type ProgramKind = "external" | "builtin" | "open";

/** What the reading of a command's writes needs to know of its text. */
export interface WriteContext {
  readonly replacements: BuiltinReplacements;
  /** Whether the caller reads what a source command sources (sourced-scripts.ts). */
  readonly isReadSource: (invocation: Invocation) => boolean;
  /** The attributes the text gives its names (variable-attributes.ts). */
  readonly attributes: VariableAttributes;
  /** What a program the run names may run (computed-programs.ts); open where not given. */
  readonly programKind?: (invocation: Invocation, program: number) => ProgramKind;
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*/;
const OPTION_RE = /^[-+]/;
export const COMPUTED_RE = /[$`]/;
const SUBSCRIPT_OPEN = "[";

/** The variable a written name stands for: `a` of `a[0]`; undefined for no name. */
export function variableOf(written: string): string | undefined {
  const name = NAME_RE.exec(written)?.[0];
  const rest = written.slice(name?.length ?? 0);
  return name !== undefined && (rest === "" || rest.startsWith("[")) ? name : undefined;
}

/** The variables of written names, or undefined where the run computes one. */
export function variablesOf(written: readonly string[]): string[] | undefined {
  // A computed subscript (`a[$i]`) still writes `a`: only the name before it counts.
  if (written.some((one) => COMPUTED_RE.test(one.split(SUBSCRIPT_OPEN)[0] ?? ""))) {
    return undefined;
  }
  return written.flatMap((one) => variableOf(one) ?? []);
}

/** The operands of a builtin after its options. */
export const operandsOf = (words: ShellCommand, program: number): ShellWord[] => {
  const after = words.slice(program + 1);
  const first = after.findIndex((word) => !OPTION_RE.test(word.value));
  return first < 0 ? [] : after.slice(first);
};

/** The options of a builtin, wherever they stand. */
export const optionsOf = (words: ShellCommand, program: number): string[] =>
  words
    .slice(program + 1)
    .map((word) => word.value)
    .filter((value) => OPTION_RE.test(value));

/** A collector of what a command writes, which stays unknown once it is. */
export class Writes {
  sets: ShellAssignment[] = [];
  unsets: string[] = [];
  locals: string[] = [];
  ends: string[] = [];
  calls: string[] = [];
  isAnyFunctionCalled = false;
  isLocal = false;
  isUnknown = false;
  isInWords = false;

  end(names: readonly string[] | undefined): void {
    if (names === undefined) {
      this.isUnknown = true;
    } else {
      appendAll(this.ends, names);
    }
  }

  result(): CommandWrites {
    const { sets, unsets, ends, isLocal, locals, calls, isAnyFunctionCalled } = this;
    if (this.isUnknown) {
      return { kind: "unknown", isInWords: this.isInWords };
    }
    return { kind: "known", sets, isLocal, unsets, ends, locals, calls, isAnyFunctionCalled };
  }
}
