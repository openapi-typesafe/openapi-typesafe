import type { ArgPiece } from "./caller-slots.js";
import { mayHideFlag } from "./flag-places.js";

/**
 * The words of a `just` command line: its options, the variables it sets (`f=-it`, `--set f -it`)
 * and the recipes it runs with their arguments, which start at the first word that is neither.
 */

const JUST_PROGRAM = "just";
/** `{{just_executable()}} gen`: a recipe that runs just itself. */
const JUST_EXECUTABLE_RE = /^\{\{[ \t]*just_executable\([ \t]*\)[ \t]*\}\}$/;
const SET_OPTION = "--set";
const SET_OPTION_PREFIX = "--set=";
/** just's options (1.60) that take the next word as their value (`-f ci.just`, `-d web`). */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  ...["-f", "--justfile", "-d", "--working-directory", "--shell", "--shell-arg", "--color"],
  ...["-F", "--dotenv-filename", "-E", "--dotenv-path", "--dotenv-command", "--chooser"],
  ...["--command-color", "--cygpath", "--ceiling", "--dump-format", "--evaluate-format"],
  ...["--global-fallback-justfile", "--group", "--indentation", "--jobs", "--justfile-name"],
  ...["--list-heading", "--list-prefix", "--tempdir", "--alias-style", "--timestamp-format"],
]);
/** The options that name the justfile, and the folder it is looked for in. */
const FILE_OPTIONS: readonly string[] = ["-f", "--justfile"];
const DIRECTORY_OPTIONS: readonly string[] = ["-d", "--working-directory"];
const VALUE_SEPARATOR = "=";
/** A command-line override of just: `name=value`, before the first recipe. */
const OVERRIDE_RE = /^([A-Za-z_][A-Za-z0-9_-]*)=/;
const OPTION_PREFIX = "-";
const PATH_SEPARATOR = "/";

/** A variable that a call sets: the word that holds its value, from `valueStart` on. */
export interface JustSetting {
  readonly name: string;
  readonly at: number;
  readonly valueStart: number;
}

/** The parts of a `just` command line, by the indexes of its words. */
export interface JustCommandLine {
  readonly programAt: number;
  readonly settings: readonly JustSetting[];
  /** The values of `-f` and `-d`, as written. */
  readonly file: string | undefined;
  readonly directory: string | undefined;
  /** The first word after the options and settings: the first recipe, if there is one. */
  readonly recipeAt: number;
}

const isJust = (word: string): boolean =>
  word.slice(word.lastIndexOf(PATH_SEPARATOR) + 1) === JUST_PROGRAM ||
  JUST_EXECUTABLE_RE.test(word);

/** The setting that starts at `at`, if one does, and the next word's index. */
function readWord(words: readonly string[], at: number) {
  const word = words[at] as string;
  if (word === SET_OPTION) {
    return { setting: { name: words[at + 1] ?? "", at: at + 2, valueStart: 0 }, next: at + 3 };
  }
  if (word.startsWith(SET_OPTION_PREFIX)) {
    const name = word.slice(SET_OPTION_PREFIX.length);
    return { setting: { name, at: at + 1, valueStart: 0 }, next: at + 2 };
  }
  if (word.startsWith(OPTION_PREFIX)) {
    return { next: at + (VALUE_OPTIONS.has(word) ? 2 : 1) };
  }
  const match = OVERRIDE_RE.exec(word);
  return match === null
    ? undefined
    : { setting: { name: match[1] as string, at, valueStart: match[0].length }, next: at + 1 };
}

/** The value of an option among the words before the first recipe: `-f x`, `--justfile=x`. */
function optionValue(words: readonly string[], names: readonly string[]): string | undefined {
  for (const [index, word] of words.entries()) {
    if (names.includes(word)) {
      return words[index + 1];
    }
    const [option = "", ...value] = word.split(VALUE_SEPARATOR);
    if (value.length > 0 && names.includes(option)) {
      return value.join(VALUE_SEPARATOR);
    }
  }
  return undefined;
}

/** The `just` command line of a command's words, or undefined where they run no just. */
export function readJustCommandLine(words: readonly string[]): JustCommandLine | undefined {
  const programAt = words.findIndex(isJust);
  if (programAt < 0) {
    return undefined;
  }
  const settings: JustSetting[] = [];
  let at = programAt + 1;
  while (at < words.length) {
    const read = readWord(words, at);
    if (read === undefined) {
      break;
    }
    if (read.setting !== undefined && read.setting.at < words.length) {
      settings.push(read.setting);
    }
    at = read.next;
  }
  const options = words.slice(programAt + 1, at);
  return {
    ...{ programAt, settings, recipeAt: Math.min(at, words.length) },
    file: optionValue(options, FILE_OPTIONS),
    directory: optionValue(options, DIRECTORY_OPTIONS),
  };
}

/** The value a setting's piece gives: the text of its word after the name. */
export function settingPiece(piece: ArgPiece, valueStart: number): ArgPiece {
  if (piece.kind === "forward") {
    return piece;
  }
  const value = piece.value.slice(valueStart);
  return { ...piece, value, isFlagRuledOut: !mayHideFlag(value) };
}
