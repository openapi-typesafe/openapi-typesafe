import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellWord } from "../shell-word-parts.js";

/**
 * The commands that make the values of a script's variables unknown to the tool (ADR-048,
 * nineteenth and twentieth reviews): a set of IFS, after which an unquoted expansion splits its
 * value at separators the tool does not follow, and a declaration of name references, whose
 * `$r` reads the variable that `r`'s value names.
 */

/** An assignment of the shell's field separators, in any command (`IFS=,`, `local IFS=:`). */
const SEPARATOR_ASSIGNMENT_RE = /^IFS\+?=/;
const ASSIGNMENT_RE = /^[A-Za-z_]\w*\+?=/;
const READ = "read";

/** Whether a word is an assignment before `read`, which uses it alone (`while IFS= read -r x`). */
const isForRead = (words: readonly ShellWord[], at: number): boolean =>
  words.slice(at + 1).find(({ value }) => !ASSIGNMENT_RE.test(value))?.value === READ;

/** Whether any of a script's commands sets IFS for the words the shell splits after it. */
export const commandsSetFieldSeparator = (commands: readonly (readonly ShellWord[])[]): boolean =>
  commands.some((words) =>
    words.some(({ value }, at) => SEPARATOR_ASSIGNMENT_RE.test(value) && !isForRead(words, at)),
  );

/** Whether each script sets IFS, read once per script: each generator command asks. */
const SETS_SEPARATOR = new WeakMap<readonly Invocation[], boolean>();

/** Whether a script sets IFS in any command. */
export function setsFieldSeparator(invocations: readonly Invocation[]): boolean {
  const known = SETS_SEPARATOR.get(invocations);
  if (known !== undefined) {
    return known;
  }
  const sets = commandsSetFieldSeparator(invocations.map(({ words }) => words));
  SETS_SEPARATOR.set(invocations, sets);
  return sets;
}

const REFERENCE_BUILTINS: ReadonlySet<string> = new Set(["declare", "local", "typeset"]);
const REFERENCE_OPTION_RE = /^-[A-Za-z]*n/;

/** Whether a command declares name references: `declare -n r=c`, `local -n`, `typeset -n`. */
export function isReferenceDeclaration(words: readonly ShellWord[]): boolean {
  const program = words.findIndex((word) => !ASSIGNMENT_RE.test(word.value));
  return (
    program >= 0 &&
    REFERENCE_BUILTINS.has(words[program]?.value ?? "") &&
    words.slice(program + 1).some((word) => REFERENCE_OPTION_RE.test(word.value))
  );
}
