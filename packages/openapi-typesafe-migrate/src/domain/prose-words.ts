import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * Words of a sentence against words of a command (ADR-048, "Fail closed", stage 5). A name
 * followed only by plain words (`openapi-typescript is used by the app`) is prose; a command
 * has an argument among its words: an option, an expansion, an operator, a path, an
 * assignment, a glob, a file name with an extension, or the `\` that continues it on the next
 * line (round 27: a sentence does not go on with a backslash).
 */

/** The kinds of file whose commands go on at the next line after a mark. */
export type ContinuedShell = "shell" | "cmd" | "powershell";

/**
 * The mark that continues a command on the next line, by the kind of file (round 28: `^` in a
 * .bat or .cmd file gave no step). The accounting reads a line without its file's kind, so a
 * word that is any of these marks makes the line a command: a sentence does not end with one.
 */
export const LINE_CONTINUATIONS: Readonly<Record<ContinuedShell, string>> = {
  shell: "\\",
  cmd: "^",
  powershell: "`",
};
const CONTINUATION_WORDS: ReadonlySet<string> = new Set(Object.values(LINE_CONTINUATIONS));

/**
 * The first characters of an argument: an option, an expansion, an operator, a glob, the shell's
 * line continuation (and any word after it, `\` + newline).
 */
const ARGUMENT_STARTS: ReadonlySet<string> = new Set([..."-$<>|&;{*~@%", LINE_CONTINUATIONS.shell]);
/** Marks inside an argument: a path, an assignment, an expansion, a glob. */
const ARGUMENT_MARKS: readonly string[] = ["/", "=", "$", "*", "{"];
/** A file name with an extension (`a.yaml`); a dot that ends a sentence is no extension. */
const FILE_NAME_RE = /\.\w/;
const WORDS_RE = /\S+/g;

/** Whether a word could be an argument of a command, not a word of a sentence (above). */
export const isArgumentLike = (word: string): boolean =>
  CONTINUATION_WORDS.has(word) ||
  ARGUMENT_STARTS.has(word[0] ?? "") ||
  ARGUMENT_MARKS.some((mark) => word.includes(mark)) ||
  FILE_NAME_RE.test(word);

/**
 * Whether a text that starts with the old generator's name is a sentence about it: words after
 * the name, and none like an argument (above).
 */
export function isSentenceAboutName(text: string): boolean {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith(GENERATOR_COMMAND)) {
    return false;
  }
  const words = trimmed.slice(GENERATOR_COMMAND.length).match(WORDS_RE) ?? [];
  return words.length > 0 && !words.some(isArgumentLike);
}
