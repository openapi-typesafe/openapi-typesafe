/**
 * The shells that run a command line given with `-c`, and where that command line is in the
 * words of a command, as the exec forms of Dockerfiles and YAML files and shell text start them.
 */

/** Shells whose `-c` option takes a command line and that run a script given as input. */
export const SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "dash", "ash", "zsh", "ksh"]);
/** The shells of Windows, which read a command line with their own quotes and paths. */
export const WINDOWS_SHELLS: ReadonlySet<string> = new Set(["cmd", "pwsh", "powershell"]);
const OPTION_PREFIXES: readonly string[] = ["-", "+"];
const SHORT_OPTION_PREFIX = "-";
const LONG_OPTION_PREFIX = "--";
const END_OF_OPTIONS = "--";
const COMMAND_OPTION = "c";
const PATH_SEPARATOR = "/";
/** A cluster of short options of a shell or `set`: `-e`, `-eo`, `+o`, `-O`. */
const SHORT_CLUSTER_RE = /^[-+][A-Za-z]+$/;
/** The options that take the next word as their value: `-o pipefail`, bash's `-O extglob`. */
const VALUE_OPTION_LETTERS_RE = /[oO]/g;
/** bash's long options that take the next word as their value (round 24): not a script file. */
const LONG_VALUE_OPTIONS: ReadonlySet<string> = new Set(["--rcfile", "--init-file"]);

/**
 * How many words a shell's (or `set`'s) option takes, itself included (round 23): each `o` or
 * `O` in a cluster takes the next word, so `-eo pipefail` is two words and `-oo a b` three. The
 * one reader of shell options for every caller (shells, `set`, the files a shell runs).
 */
export const shellOptionWidth = (word: string): number => {
  if (LONG_VALUE_OPTIONS.has(word)) {
    return 2;
  }
  return SHORT_CLUSTER_RE.test(word) ? 1 + (word.match(VALUE_OPTION_LETTERS_RE)?.length ?? 0) : 1;
};

const isShellOption = (word: string): boolean =>
  OPTION_PREFIXES.some((prefix) => word.startsWith(prefix));

/**
 * The command line of `["sh", "-c", "…"]` (also `/bin/bash -o pipefail -ec`, `bash -c -- "…"`): as
 * the shell reads it, the first word that is not an option, after `--` that ends the options,
 * when a short option holds `c`.
 */
export function shellScript<Word extends { readonly value: string }>(
  words: readonly Word[],
): Word | undefined {
  const program = words[0]?.value.split(PATH_SEPARATOR).at(-1) ?? "";
  if (!SHELLS.has(program)) {
    return undefined;
  }
  let hasCommandOption = false;
  let index = 1;
  for (let word = words[index]?.value; word !== undefined; word = words[index]?.value) {
    if (word === END_OF_OPTIONS || !isShellOption(word)) {
      const script = word === END_OF_OPTIONS ? words[index + 1] : words[index];
      return hasCommandOption ? script : undefined;
    }
    const isShort = word.startsWith(SHORT_OPTION_PREFIX) && !word.startsWith(LONG_OPTION_PREFIX);
    hasCommandOption ||= isShort && word.includes(COMMAND_OPTION);
    index += shellOptionWidth(word);
  }
  return undefined;
}

/**
 * The index of the last word of a shell's options after its program at `program` (`--`
 * included), or `program` where it has none: the words after it are the script's parameters
 * where the shell reads its script from its input (`bash -s -- a b`).
 */
export function shellOptionsEnd<Word extends { readonly value: string }>(
  words: readonly Word[],
  program: number,
): number {
  let index = program + 1;
  for (let word = words[index]?.value; word !== undefined; word = words[index]?.value) {
    if (word === END_OF_OPTIONS) {
      return index;
    }
    if (!isShellOption(word)) {
      break;
    }
    index += shellOptionWidth(word);
  }
  return Math.min(index, words.length) - 1;
}
