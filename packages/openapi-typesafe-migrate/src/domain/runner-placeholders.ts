/**
 * The placeholders of the script runners that pass their own arguments into a task (round 21):
 * `run-s "gen -- {1}" -- -it` and `concurrently -P "npm:gen -- {@}" -- -it` run `gen` with
 * `-it` (npm-run-all docs, "Argument placeholders"; concurrently docs, "Passthrough
 * arguments"). `{N}` is the Nth argument, `{@}` all of them as words, `{*}` all of them as one.
 */

const PLACEHOLDER_RE = /\{(\d+|@|\*)\}/g;
const HAS_PLACEHOLDER_RE = /\{(?:\d+|@|\*)\}/;
/** A word that is one placeholder as a whole, quoted or not, with its key. */
const WHOLE_PLACEHOLDER_RE = /^["']?\{(\d+|@|\*)\}["']?$/;
const ALL_WORDS = "{@}";
const WORD_SEPARATOR = " ";
const END_OF_OPTIONS = "--";
const PATH_SEPARATOR = "/";
/** `concurrently` and its short name. */
export const CONCURRENT_RUNNERS: ReadonlySet<string> = new Set(["concurrently", "conc"]);
/** The `concurrently` options that give its words after `--` to the commands' placeholders. */
const PASSTHROUGH_OPTIONS: ReadonlySet<string> = new Set(["-P", "--passthrough-arguments"]);
const PASSTHROUGH_ASSIGNMENT = "--passthrough-arguments=";
const OFF_VALUE = "false";

/** Whether an option of `concurrently` turns on its placeholders (`-P`, `…=true`). */
export const isPassthroughOption = (word: string): boolean =>
  PASSTHROUGH_OPTIONS.has(word) ||
  (word.startsWith(PASSTHROUGH_ASSIGNMENT) &&
    word.slice(PASSTHROUGH_ASSIGNMENT.length) !== OFF_VALUE);

/**
 * The arguments that a `concurrently` command gives the placeholders of its command lines
 * (round 23): its words after `--`, with `-P`; undefined without it, where `{1}` stays text
 * (concurrently docs, "Passthrough arguments"), and for any other program.
 */
export function placeholderArgumentsOf(values: readonly string[]): readonly string[] | undefined {
  const at = values.findIndex((value) =>
    CONCURRENT_RUNNERS.has(value.split(PATH_SEPARATOR).at(-1) ?? ""),
  );
  if (at < 0) {
    return undefined;
  }
  const { own, args } = runnerArguments(values.slice(at + 1));
  return own.some(isPassthroughOption) ? args : undefined;
}

/** What a word with placeholders gives the program: known text, or unknown text. */
export type PlaceholderFill =
  | { readonly isKnown: false }
  | { readonly isKnown: true; readonly text: string };

/**
 * What the runner puts in a word with placeholders, given its arguments (round 23): a word that
 * is one `{N}` with that argument written is it; `{@}` and `{*}` take a caller's words too, and
 * a placeholder glued to text (`-{1}`, `--x={1}`) makes a word the tool does not read, so both
 * are unknown. Undefined for a word with no placeholder.
 */
export function placeholderFill(raw: string, args: readonly string[]): PlaceholderFill | undefined {
  if (!HAS_PLACEHOLDER_RE.test(raw)) {
    return undefined;
  }
  const index = Number(WHOLE_PLACEHOLDER_RE.exec(raw)?.[1]);
  const text = Number.isInteger(index) ? args[index - 1] : undefined;
  return text === undefined ? { isKnown: false } : { isKnown: true, text };
}

/** A runner's words before its `--`, and its arguments after it, which fill the placeholders. */
export function runnerArguments(words: readonly string[]) {
  const end = words.indexOf(END_OF_OPTIONS);
  return end < 0
    ? { own: words, args: [] }
    : { own: words.slice(0, end), args: words.slice(end + 1) };
}

/** The value of one placeholder: its argument, or all of them joined. */
function placeholderValue(key: string, args: readonly string[]): string {
  const index = Number(key);
  return Number.isInteger(index) ? (args[index - 1] ?? "") : args.join(WORD_SEPARATOR);
}

/**
 * A task's words with its placeholders filled by the runner's arguments; a word that was only a
 * placeholder with no argument is gone, as the runner drops it. A placeholder glued to text
 * (`--x={1}`) stays unfilled (round 23): the word it makes is unknown, as a caller's expansion.
 */
export function filledPlaceholders(words: readonly string[], args: readonly string[]): string[] {
  return words.flatMap((word) => {
    if (word === ALL_WORDS) {
      return [...args];
    }
    if (HAS_PLACEHOLDER_RE.test(word) && !WHOLE_PLACEHOLDER_RE.test(word)) {
      return [word];
    }
    const filled = word.replace(PLACEHOLDER_RE, (_whole, key: string) =>
      placeholderValue(key, args),
    );
    return filled === "" && word !== "" ? [] : [filled];
  });
}
