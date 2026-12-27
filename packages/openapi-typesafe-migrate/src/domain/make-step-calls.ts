/**
 * What a `make` command line asks for (GNU make's options, `make --help`): the folder it reads
 * its Makefile in (`-C web`, `--directory=web`, from the folder it runs in, one after another)
 * and its goals. An option that names another Makefile or text (`-f x.mk`, `--eval=…`) makes
 * the call one the tool does not read.
 */

/** A make call: the folders `-C` names, in order, and its goals; or one the tool cannot read. */
export type MakeCall =
  | { readonly kind: "read"; readonly directories: readonly string[]; readonly goals: string[] }
  | { readonly kind: "unknown" };

const UNKNOWN: MakeCall = { kind: "unknown" };
const OPTION_PREFIX = "-";
const LONG_PREFIX = "--";
const OPTION_VALUE = "=";
const DIRECTORY_LETTER = "C";
const DIRECTORY_OPTION = "--directory";
/** Short options whose value is the rest of the word or the next word. */
const VALUE_LETTERS: ReadonlySet<string> = new Set(["C", "f", "I", "o", "W"]);
/** Short options whose value is optional: the rest of the word, or a next word of digits. */
const OPTIONAL_VALUE_LETTERS: ReadonlySet<string> = new Set(["j", "l"]);
/** Options that read other make text: the call may run any recipe. */
const UNREAD_LETTERS: ReadonlySet<string> = new Set(["f"]);
const UNREAD_OPTIONS: ReadonlySet<string> = new Set(["--file", "--makefile", "--eval"]);
/** Long options whose value is the next word when it has no `=`. */
const LONG_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  ...["--directory", "--include-dir", "--old-file", "--assume-old", "--new-file"],
  ...["--assume-new", "--what-if"],
]);
/** Long options whose value is optional: after `=`, or a next word of digits. */
const LONG_OPTIONAL_OPTIONS: ReadonlySet<string> = new Set(["--jobs", "--load-average"]);
const DIGITS_RE = /^\d+(?:\.\d+)?$/;
/** make reads a word with `=` as a variable it sets, not a goal. */
const ASSIGNMENT_RE = /^\s*[^=\s]+\s*=/;
/** A goal set on the command line (`make .DEFAULT_GOAL=x`): the goal is one the run gives. */
const DEFAULT_GOAL_SET_RE = /^\.DEFAULT_GOAL\s*[:+?!]*=/;
/** Text the run fills (`$TARGET`, `$(echo env)`, `` `x` ``, `${{ inputs.target }}`). */
const COMPUTED_RE = /[$`]|\{\{/;

/**
 * What a call with these words after `make` asks for. A goal or folder the run computes may be
 * any target, so the call is one the tool does not read.
 */
export function makeCall(words: readonly string[]): MakeCall {
  const directories: string[] = [];
  const goals: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] as string;
    if (DEFAULT_GOAL_SET_RE.test(word)) {
      return UNKNOWN;
    }
    if (!word.startsWith(OPTION_PREFIX) || word === OPTION_PREFIX) {
      if (!ASSIGNMENT_RE.test(word)) {
        goals.push(word);
      }
      continue;
    }
    const read = word.startsWith(LONG_PREFIX)
      ? longOption(word, words[at + 1])
      : shortOptions(word, words[at + 1]);
    if (read === undefined) {
      return UNKNOWN;
    }
    if (read.directory !== undefined) {
      directories.push(read.directory);
    }
    at += read.isNextUsed ? 1 : 0;
  }
  const isComputed = [...directories, ...goals].some((word) => COMPUTED_RE.test(word));
  return isComputed ? UNKNOWN : { kind: "read", directories, goals };
}

/** What one option word gives: a folder, and whether it took the next word as its value. */
interface OptionRead {
  readonly directory: string | undefined;
  readonly isNextUsed: boolean;
}

/** A long option (`--directory=web`, `--jobs 4`); undefined for one that reads other text. */
function longOption(word: string, next: string | undefined): OptionRead | undefined {
  const [name = "", value] = word.split(OPTION_VALUE, 2);
  if (UNREAD_OPTIONS.has(name)) {
    return undefined;
  }
  const isNumber = next !== undefined && DIGITS_RE.test(next);
  const isNextUsed =
    value === undefined &&
    (LONG_VALUE_OPTIONS.has(name) || (LONG_OPTIONAL_OPTIONS.has(name) && isNumber));
  const given = isNextUsed ? next : value;
  const isDirectory = name === DIRECTORY_OPTION;
  return isDirectory && given === undefined
    ? undefined
    : { directory: isDirectory ? given : undefined, isNextUsed };
}

/** A word of short options (`-sC web`, `-j4`); undefined for one that reads other text. */
function shortOptions(word: string, next: string | undefined): OptionRead | undefined {
  for (let at = 1; at < word.length; at += 1) {
    const letter = word[at] as string;
    if (UNREAD_LETTERS.has(letter)) {
      return undefined;
    }
    const rest = word.slice(at + 1);
    if (VALUE_LETTERS.has(letter)) {
      const isNextUsed = rest === "";
      const value = isNextUsed ? next : rest;
      const isDirectory = letter === DIRECTORY_LETTER;
      return isDirectory && value === undefined
        ? undefined
        : { directory: isDirectory ? value : undefined, isNextUsed };
    }
    if (OPTIONAL_VALUE_LETTERS.has(letter)) {
      const isNextUsed = rest === "" && next !== undefined && DIGITS_RE.test(next);
      return { directory: undefined, isNextUsed };
    }
  }
  return { directory: undefined, isNextUsed: false };
}
