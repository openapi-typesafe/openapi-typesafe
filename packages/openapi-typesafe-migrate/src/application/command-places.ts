import { GENERATOR_COMMAND } from "../domain/package-names.js";

/**
 * Whether a line of a file the tool does not read names the old generator in a command-like
 * place (round 21): at the start of the line or of a list item (`- `), after a quote, `=`, `:`,
 * `,`, a bracket or a shell operator, after a program that runs or installs it (`npx`, `exec`,
 * `pnpm`, with options between), or as a path into `node_modules`; never as a key
 * (`"openapi-typescript": "^7"`) or as part of another name (`openapi-typescript-x`). Each place
 * is checked by a scan back over the text right before the name, so a line costs its length,
 * where one regular expression was polynomial (linear-regexes.test.ts).
 */

/** The programs before a word that run or install it. */
const RUNNERS: ReadonlySet<string> = new Set([
  ...["npx", "bunx", "pnpx", "npm", "pnpm", "yarn", "bun", "exec", "dlx", "x", "run"],
  ...["env", "sudo", "call", "start", "node"],
]);
/**
 * The launchers that run a package by its name (`npx`, `bunx`, `pnpx`, `pnpm dlx`/`exec`,
 * `yarn dlx`, `npm exec`): in a data file, a name after one is a command, with or without words.
 */
const LAUNCHERS: ReadonlySet<string> = new Set(["npx", "bunx", "pnpx", "dlx", "exec"]);
/** Characters that end a value: no argument follows the name before them. */
const VALUE_ENDS: ReadonlySet<string> = new Set([..."\"'`,]})"]);
/** Characters after which a value or a command starts. */
const OPENERS: ReadonlySet<string> = new Set([..."\"'`=:;&|({[,"]);
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);
const PACKAGE_PATHS = ["node_modules/", "node_modules/.bin/"];
const LIST_ITEM = "-";
const OPTION = "-";
const KEY_END = ":";
const ASSIGN = "=";
const KEY_ENDS: ReadonlySet<string> = new Set([KEY_END]);
/** The ends of a key in a structured data file: YAML and JSON `:`, TOML and INI `=`. */
const DATA_KEY_ENDS: ReadonlySet<string> = new Set([KEY_END, ASSIGN]);
const NAME_CHAR_RE = /[\w-]/;
const BLANK_RE = /\s/;

const isBlank = (char: string | undefined): boolean => char !== undefined && BLANK_RE.test(char);

/** The offset before the blanks that end at `end`. */
function skipBlanksBack(line: string, end: number): number {
  let at = end;
  while (at > 0 && isBlank(line[at - 1])) {
    at--;
  }
  return at;
}

/** The start of the blank-free word that ends at `end`. */
function wordStartBack(line: string, end: number): number {
  let at = end;
  while (at > 0 && !isBlank(line[at - 1])) {
    at--;
  }
  return at;
}

/** Whether the name at `at` is at the start of the line or of a list item. */
function isLineStart(line: string, at: number): boolean {
  const before = skipBlanksBack(line, at);
  if (before === 0) {
    return true;
  }
  const isItem = line[before - 1] === LIST_ITEM && before < at;
  return isItem && skipBlanksBack(line, before - 1) === 0;
}

/** Whether a runner of `runners`, with options after it, stands right before the name at `at`. */
function followsRunner(line: string, at: number, runners = RUNNERS): boolean {
  let end = skipBlanksBack(line, at);
  if (end === at) {
    return false;
  }
  for (;;) {
    const start = wordStartBack(line, end);
    const word = line.slice(start, end);
    if (!word.startsWith(OPTION)) {
      // A quote may open the command right before its program (`"npx openapi-typescript"`).
      const bare = word.slice(Math.max(word.lastIndexOf("'"), word.lastIndexOf('"')) + 1);
      return runners.has(bare);
    }
    const next = skipBlanksBack(line, start);
    if (next === start) {
      return false;
    }
    end = next;
  }
}

/**
 * Whether the name that ends at `end` is a key: a quote may close it, blanks may follow, then
 * one of `ends` (`:`; in a data file also a TOML or INI `=`, `openapi-typescript = "7.0.0"`).
 */
function isKey(line: string, end: number, ends: ReadonlySet<string> = KEY_ENDS): boolean {
  let at = QUOTES.has(line[end] ?? "") ? end + 1 : end;
  while (isBlank(line[at])) {
    at++;
  }
  const char = line[at] ?? "";
  return ends.has(char) && !(char === ASSIGN && line[at + 1] === ASSIGN);
}

/** Whether the old name at `at` of a line is in a command-like place (above). */
function isCommandPlace(line: string, at: number): boolean {
  const end = at + GENERATOR_COMMAND.length;
  if (NAME_CHAR_RE.test(line[end] ?? "") || isKey(line, end)) {
    return false;
  }
  const opener = line[skipBlanksBack(line, at) - 1] ?? "";
  return (
    isLineStart(line, at) ||
    OPENERS.has(opener) ||
    PACKAGE_PATHS.some((path) => line.startsWith(path, at - path.length)) ||
    followsRunner(line, at)
  );
}

/** Whether some occurrence of the old name in a line passes a check of its offset. */
function hasPlace(line: string, isPlace: (line: string, at: number) => boolean): boolean {
  for (let at = line.indexOf(GENERATOR_COMMAND); at !== -1; ) {
    if (isPlace(line, at)) {
      return true;
    }
    at = line.indexOf(GENERATOR_COMMAND, at + 1);
  }
  return false;
}

/** Whether a line names the old generator in a command-like place. */
export const hasCommandPlace = (line: string): boolean => hasPlace(line, isCommandPlace);

/**
 * Whether the name that ends at `end` is followed by an argument: a blank, then a word that
 * does not close its value (a quote, a bracket, a comma or the line's end).
 */
function hasArgumentAfter(line: string, end: number): boolean {
  if (!isBlank(line[end])) {
    return false;
  }
  let at = end;
  while (isBlank(line[at])) {
    at++;
  }
  return at < line.length && !VALUE_ENDS.has(line[at] as string);
}

/**
 * Whether the old name at `at` is in command shape (twenty-fourth review): after a launcher
 * (`npx`, `pnpm dlx`, `npm exec`), or at the start of a value with an argument after it
 * (`"openapi-typescript a.yaml"`, `node_modules/.bin/openapi-typescript a.yaml`).
 */
function isCommandShape(line: string, at: number): boolean {
  const end = at + GENERATOR_COMMAND.length;
  if (NAME_CHAR_RE.test(line[end] ?? "") || isKey(line, end, DATA_KEY_ENDS)) {
    return false;
  }
  if (followsRunner(line, at, LAUNCHERS)) {
    return true;
  }
  const opener = line[skipBlanksBack(line, at) - 1] ?? "";
  const isValueStart =
    isLineStart(line, at) ||
    OPENERS.has(opener) ||
    PACKAGE_PATHS.some((path) => line.startsWith(path, at - path.length));
  return isValueStart && hasArgumentAfter(line, end);
}

/**
 * Whether a line of a structured data file (non-run-files.ts) names the old generator in
 * command shape: a bare package or file name there is data.
 */
export const hasCommandShape = (line: string): boolean => hasPlace(line, isCommandShape);
