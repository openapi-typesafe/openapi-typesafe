import { appendAll } from "./list-append.js";

/**
 * The values that a `just` call sets on its command line (round 24): `just f=-it gen`,
 * `just --set f -it gen`, `just --set=f -it gen`. just gives each a variable of the justfile in
 * place of its own value, so a recipe line that pastes it (`npx openapi-typescript a.yaml {{f}}`)
 * runs the call's words. The words are the user's and keep their place, as any caller's do: the
 * call gets a step that names the old flags it passes (application/just-run-callers.ts).
 */

/** The names of the programs that run just. */
const JUST_PROGRAMS: ReadonlySet<string> = new Set(["just"]);
const SET_OPTION = "--set";
const SET_OPTION_PREFIX = "--set=";
/** just's options that take the next word as their value (`-f ci.just`, `-d web`). */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  ...["-f", "--justfile", "-d", "--working-directory", "--shell", "--shell-arg", "--color"],
  ...["--dotenv-filename", "--dotenv-path", "-E", "--chooser", "--command-color", "--timestamp"],
  ...["--list-heading", "--list-prefix", "--tempdir", "--alias-style", "--timestamp-format"],
]);
/** A command-line override of just: `name=value`, before the first recipe. */
const OVERRIDE_RE = /^[A-Za-z_][A-Za-z0-9_-]*=/;
const OPTION_PREFIX = "-";
const ASSIGN = "=";
const PATH_SEPARATOR = "/";

const baseName = (value: string): string => value.split(PATH_SEPARATOR).at(-1) ?? "";

/** The value one word gives at `at` (an override or a `--set`), and the next word's index. */
function valueAt(words: readonly string[], at: number): { value?: string; next: number } | null {
  const word = words[at] as string;
  if (word === SET_OPTION) {
    return { value: words[at + 2] ?? "", next: at + 3 };
  }
  if (word.startsWith(SET_OPTION_PREFIX)) {
    return { value: words[at + 1] ?? "", next: at + 2 };
  }
  if (word.startsWith(OPTION_PREFIX)) {
    return { next: at + (VALUE_OPTIONS.has(word) ? 2 : 1) };
  }
  return OVERRIDE_RE.test(word)
    ? { value: word.slice(word.indexOf(ASSIGN) + 1), next: at + 1 }
    : null;
}

/** Whether the recipe that a call names (`gen`, `ci/gen`, `ci::gen`) passes its arguments on. */
export type PassesArguments = (recipe: string) => boolean;

const MODULE_SEPARATOR_RE = /\/|::/;
const recipeName = (word: string): string => word.split(MODULE_SEPARATOR_RE).at(-1) ?? "";

/**
 * The values that the `just` call of a command's words sets, as written, and the arguments of
 * its recipes (round 27): both reach a recipe line that pastes a value. The arguments count only
 * when the first recipe passes them on (round 28, just-passing-recipes.ts). Undefined where the
 * words run no just. The overrides end at the first recipe name.
 */
export function justCommandLineValues(
  words: readonly string[],
  passesArguments: PassesArguments = () => true,
): string[] | undefined {
  const start = words.findIndex((word) => JUST_PROGRAMS.has(baseName(word)));
  if (start < 0) {
    return undefined;
  }
  const values: string[] = [];
  for (let at = start + 1; at < words.length; ) {
    const read = valueAt(words, at);
    if (read === null) {
      // The words after the first recipe are its arguments (`just types -it`), which a recipe
      // parameter pastes as `{{ flags }}`, or the names of more recipes.
      appendAll(
        values,
        passesArguments(recipeName(words[at] as string)) ? words.slice(at + 1) : [],
      );
      break;
    }
    appendAll(values, read.value === undefined ? [] : [read.value]);
    at = read.next;
  }
  return values;
}
