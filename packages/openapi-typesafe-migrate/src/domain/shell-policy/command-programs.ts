import { commandRoles } from "../command-roles.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { type BuiltinReplacements, isWrappedAt } from "./builtin-replacements.js";

/**
 * What a shell command runs, as the reading of its writes sees it (command-writes.ts): the
 * program past its leading assignments, element ones too, the function of the project it
 * calls, and the assignments before it that stay set after it.
 */

/** A leading assignment of a command, of an element too: `v=x`, `a[1]=x`, `v+=x`. */
const LEADING_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*/;
/** The special builtins of POSIX 2.14: in sh the assignments before one stay set after it. */
const SPECIAL_BUILTINS: ReadonlySet<string> = new Set([
  ":",
  ".",
  "break",
  "continue",
  "eval",
  "exec",
  "exit",
  "export",
  "readonly",
  "return",
  "set",
  "shift",
  "source",
  "times",
  "trap",
  "unset",
]);

/**
 * The index of the program a command runs: past its leading assignments, element ones too
 * (`a[1]=x cmd`), and the launchers command-roles.ts reads; undefined for none.
 */
export function programIndexOf(words: ShellCommand): number | undefined {
  const leading = words.findIndex((word) => !LEADING_ASSIGNMENT_RE.test(word.raw));
  if (leading < 0) {
    return undefined;
  }
  return leading + (commandRoles(words.slice(leading)).program ?? 0);
}

/**
 * The function of the project a command calls: of the text or of a file it sources, by the
 * command's own name, not after `command` or `builtin`. Undefined for any other command.
 */
export function calledFunction(
  { words }: Invocation,
  replacements: BuiltinReplacements,
): string | undefined {
  const program = programIndexOf(words);
  const name = words[program ?? -1]?.value;
  const isCall = program !== undefined && !isWrappedAt(words, program);
  return isCall && name !== undefined && replacements.isFunction(name) ? name : undefined;
}

/**
 * The names a command's leading assignments keep after it: in POSIX sh those before a special
 * builtin (`v=x :`) or a function stay set, with a value the tool does not follow there.
 */
export function keptAssignments(words: ShellCommand, program: number, isCall: boolean): string[] {
  if (!isCall && !SPECIAL_BUILTINS.has(words[program]?.value ?? "")) {
    return [];
  }
  return words.slice(0, program).flatMap((word) => NAME_RE.exec(word.raw)?.[0] ?? []);
}
