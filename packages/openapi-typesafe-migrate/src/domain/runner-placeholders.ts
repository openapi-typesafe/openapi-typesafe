/**
 * The placeholders of the script runners that pass their own arguments into a task (round 21):
 * `run-s "gen -- {1}" -- -it` and `concurrently -P "npm:gen -- {@}" -- -it` run `gen` with
 * `-it` (npm-run-all docs, "Argument placeholders"; concurrently docs, "Passthrough
 * arguments"). `{N}` is the Nth argument, `{@}` all of them as words, `{*}` all of them as one.
 */

const PLACEHOLDER_RE = /\{(\d+|@|\*)\}/g;
const ALL_WORDS = "{@}";
const WORD_SEPARATOR = " ";
const END_OF_OPTIONS = "--";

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
 * placeholder with no argument is gone, as the runner drops it.
 */
export function filledPlaceholders(words: readonly string[], args: readonly string[]): string[] {
  return words.flatMap((word) => {
    if (word === ALL_WORDS) {
      return [...args];
    }
    const filled = word.replace(PLACEHOLDER_RE, (_whole, key: string) =>
      placeholderValue(key, args),
    );
    return filled === "" && word !== "" ? [] : [filled];
  });
}
