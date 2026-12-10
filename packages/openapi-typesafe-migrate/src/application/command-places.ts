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
/** Characters after which a value or a command starts. */
const OPENERS: ReadonlySet<string> = new Set([..."\"'`=:;&|({[,"]);
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);
const PACKAGE_PATHS = ["node_modules/", "node_modules/.bin/"];
const LIST_ITEM = "-";
const OPTION = "-";
const KEY_END = ":";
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

/** Whether a runner, with options after it, stands right before the name at `at`. */
function followsRunner(line: string, at: number): boolean {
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
      return RUNNERS.has(bare);
    }
    const next = skipBlanksBack(line, start);
    if (next === start) {
      return false;
    }
    end = next;
  }
}

/** Whether the name that ends at `end` is a key: a quote may close it, blanks may follow. */
function isKey(line: string, end: number): boolean {
  let at = QUOTES.has(line[end] ?? "") ? end + 1 : end;
  while (isBlank(line[at])) {
    at++;
  }
  return line[at] === KEY_END;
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

/** Whether a line names the old generator in a command-like place. */
export function hasCommandPlace(line: string): boolean {
  for (let at = line.indexOf(GENERATOR_COMMAND); at !== -1; ) {
    if (isCommandPlace(line, at)) {
      return true;
    }
    at = line.indexOf(GENERATOR_COMMAND, at + 1);
  }
  return false;
}
