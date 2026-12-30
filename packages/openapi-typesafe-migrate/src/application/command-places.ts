import { isMidLineCommand } from "../domain/mid-line-command.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { isArgumentLike } from "../domain/prose-words.js";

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
/** The programs that look the next word up, as a program or in a file. */
const LOOKUPS: ReadonlySet<string> = new Set([
  ...["which", "command", "where", "Get-Command", "get-command", "gcm", "grep", "findstr"],
]);
const INSTALLERS: ReadonlySet<string> = new Set(["i", "install", "add"]);
const GLOBAL_OPTIONS: ReadonlySet<string> = new Set(["-g", "--global"]);
/** Characters that end a value: no argument follows the name before them. */
const VALUE_ENDS: ReadonlySet<string> = new Set([..."\"'`,]})"]);
/** Characters after which a value or a command starts. */
const OPENERS: ReadonlySet<string> = new Set([..."\"'`=:;&|({[,"]);
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);
/** The folders of a package path, with a POSIX or a Windows separator. */
const PACKAGE_PATHS = [
  "node_modules/",
  "node_modules/.bin/",
  "node_modules\\",
  "node_modules\\.bin\\",
];
/**
 * The folders whose files a shell runs by path (`node_modules/.bin/openapi-typescript`,
 * `./bin/openapi-typescript`): a name after one is run, whatever words follow it.
 */
const RUN_PATHS = [...PACKAGE_PATHS, ".bin/", "bin/", ".bin\\", "bin\\"];
const LIST_ITEM = "-";
const OPTION = "-";
const KEY_END = ":";
const ASSIGN = "=";
const KEY_ENDS: ReadonlySet<string> = new Set([KEY_END]);
/** The ends of a key in a structured data file: YAML and JSON `:`, TOML and INI `=`. */
const DATA_KEY_ENDS: ReadonlySet<string> = new Set([KEY_END, ASSIGN]);
/**
 * The characters before a program name in a word: a quote, a key's `=` or `:`, a path's `/`,
 * and the `(` of a substitution or a subshell (`$(npx openapi-typescript …)`).
 */
const PROGRAM_PREFIX_ENDS: ReadonlySet<string> = new Set([..."\"'`=:/("]);
const DOUBLE_QUOTE = '"';
/** What joins the packages of a dependency selector: `a>b` (pnpm), `a/b` (yarn), `a@1`. */
const SELECTOR_SEPARATORS: ReadonlySet<string> = new Set([">", "/", "@"]);
/** The mark of a recipe line that make and just do not echo (`@bunx …`). */
const QUIET_PREFIX = "@";
/** The suffix of a Windows program (`npx.cmd`, `node.exe`). */
const WINDOWS_PROGRAM_SUFFIX_RE = /\.(?:cmd|exe|bat)$/i;
const NAME_CHAR_RE = /[\w-]/;
const WORD_RE = /\S+/g;
const BLANK_RE = /\s/;
const LETTER_RE = /[a-z]/i;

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

/**
 * The program name of a word: past a quote that opens the command (`"npx`), a key that sets it
 * (`command=npx`, `ExecStart=/usr/bin/npx`) and the folders of its path.
 */
function programName(word: string): string {
  let start = 0;
  for (const [at, char] of [...word].entries()) {
    if (PROGRAM_PREFIX_ENDS.has(char)) {
      start = at + 1;
    }
  }
  const quiet = word[start] === QUIET_PREFIX ? start + 1 : start;
  return word.slice(quiet).replace(WINDOWS_PROGRAM_SUFFIX_RE, "");
}

/** The word that ends at `end` and the offset before the blanks in front of it, if any. */
function wordBack(line: string, end: number): { readonly word: string; readonly next?: number } {
  const start = wordStartBack(line, end);
  const next = skipBlanksBack(line, start);
  return next === start ? { word: line.slice(start, end) } : { word: line.slice(start, end), next };
}

/**
 * Whether a runner of `runners`, with options after it, stands right before the name at `at`.
 * An option may take a value (`npx --prefix web openapi-typescript`, `-p openapi-typescript@7`),
 * so a word right after an option is read as its value. A program the value would be instead
 * (`npx -y foo openapi-typescript`) then reads as the runner's: a step more, never one less.
 */
function followsRunner(line: string, at: number, runners = RUNNERS): boolean {
  let end = skipBlanksBack(line, at);
  if (end === at) {
    return false;
  }
  for (;;) {
    const { word, next } = wordBack(line, end);
    if (runners.has(programName(word))) {
      return true;
    }
    if (next === undefined) {
      return false;
    }
    const before = wordBack(line, next);
    if (!word.startsWith(OPTION) && !before.word.startsWith(OPTION)) {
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

/** Whether the old name at `at` starts a line, a list item or a value, or a package path. */
function isValueStart(line: string, at: number): boolean {
  const opener = line[skipBlanksBack(line, at) - 1] ?? "";
  return (
    isLineStart(line, at) ||
    OPENERS.has(opener) ||
    PACKAGE_PATHS.some((path) => line.startsWith(path, at - path.length))
  );
}

/**
 * Whether the words after the name that ends at `end`, up to the end of its value, are a
 * sentence: at least one word and none like an argument (`openapi-typescript is used by the
 * app`). A name with no words after it, or with an argument among them, may be a command. A
 * word must start after the name: text glued to it (`openapi-typescript$(V)`) is no sentence.
 */
function isProseAfter(segments: readonly ValueSegment[], end: number): boolean {
  let [low, high] = [0, segments.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    [low, high] = (segments[middle]?.start ?? 0) <= end ? [middle, high] : [low, middle - 1];
  }
  const segment = segments[low];
  return segment !== undefined && segment.lastWordStart > end && segment.lastArgumentStart < end;
}

/** A piece of a line between value ends, with where its last word and last argument start. */
interface ValueSegment {
  readonly start: number;
  readonly end: number;
  readonly lastWordStart: number;
  readonly lastArgumentStart: number;
}

/** The value segments of a line (above), in one pass over it. */
function valueSegmentsOf(line: string): readonly ValueSegment[] {
  const segments: ValueSegment[] = [];
  let start = 0;
  for (let at = 0; at <= line.length; at++) {
    if (at === line.length || VALUE_ENDS.has(line[at] as string)) {
      segments.push(segmentOf(line, start, at));
      start = at + 1;
    }
  }
  return segments;
}

/** One value segment of a line from `start` to `end` (above). */
function segmentOf(line: string, start: number, end: number): ValueSegment {
  let [lastWordStart, lastArgumentStart] = [-1, -1];
  for (const match of line.slice(start, end).matchAll(WORD_RE)) {
    lastWordStart = start + (match.index ?? 0);
    lastArgumentStart = isArgumentLike(match[0]) ? lastWordStart : lastArgumentStart;
  }
  return { start, end, lastWordStart, lastArgumentStart };
}

/** Whether the old name at `at` is run by a path into `node_modules` or a `bin` folder. */
const isRunPath = (line: string, at: number): boolean =>
  RUN_PATHS.some((path) => line.startsWith(path, at - path.length));

/**
 * The words after the name that ends at `end`, up to the end of its value or the next name: each
 * name reads its own stretch of the line, so a line costs its length (linear time).
 */
function wordsAfter(line: string, end: number, segments: readonly ValueSegment[]): string {
  const valueEnd = segments.find((segment) => segment.end >= end)?.end ?? line.length;
  const next = line.indexOf(GENERATOR_COMMAND, end);
  return line.slice(end, next === -1 ? valueEnd : Math.min(next, valueEnd));
}

/** Whether the package at `at` is installed as a program (`npm i -g openapi-typescript`). */
const isGlobalInstall = (line: string, at: number): boolean =>
  GLOBAL_OPTIONS.has(wordBack(line, skipBlanksBack(line, at)).word) &&
  followsRunner(line, at, INSTALLERS);

/**
 * Whether the old name at `at` of a line is in a command-like place (above, round 27): after a
 * runner, run by a path into `node_modules` or `bin`, at the start of a value whose words after
 * it are not a sentence, or in the middle of a line with a spec and an option after it
 * (mid-line-command.ts).
 */
const isCommandPlace: PlaceCheck = (line, at, segments) => {
  const end = at + GENERATOR_COMMAND.length;
  if (NAME_CHAR_RE.test(line[end] ?? "") || isKey(line, end)) {
    return false;
  }
  if (followsRunner(line, at) || isRunPath(line, at)) {
    return true;
  }
  const isLookup = followsRunner(line, at, LOOKUPS) || isGlobalInstall(line, at);
  if (isLookup && !LETTER_RE.test(line.slice(end).trimStart()[0] ?? "")) {
    return true;
  }
  if (isLookup || isValueStart(line, at)) {
    return !isProseAfter(segments(), end);
  }
  return isMidLineCommand(wordsAfter(line, end, segments()));
};

/** Whether a line names the old generator as a key (`"openapi-typescript": "^7"`, `x = 7`). */
export const isKeyMention = (line: string): boolean =>
  hasPlace(line, (text, at) => isKey(text, at + GENERATOR_COMMAND.length, DATA_KEY_ENDS));

/**
 * Whether the old name at `at` is a part of a path of packages (`openapi-typescript>typescript`,
 * `**\/openapi-typescript/x`): a dependency selector. As a key it matches the old package's
 * tree, which the migration removes, so it matches nothing.
 */
const isSelectorPart: PlaceCheck = (line, at) =>
  SELECTOR_SEPARATORS.has(line[at + GENERATOR_COMMAND.length] ?? "") ||
  SELECTOR_SEPARATORS.has(line[at - 1] ?? "");

/** Whether the old name at `at` is such a part in a double-quoted key, anywhere on the line. */
const isQuotedSelectorPart: PlaceCheck = (line, at, segments) => {
  const close = line.indexOf(DOUBLE_QUOTE, at + GENERATOR_COMMAND.length);
  const isQuoted = line.lastIndexOf(DOUBLE_QUOTE, at) >= 0 && close >= 0;
  return isSelectorPart(line, at, segments) && isQuoted && isKey(line, close, KEY_ENDS);
};

/** The key that starts a YAML line, plain or quoted, with no blank in it. */
const YAML_KEY_RE = /^\s*(\S+):(?=\s|$)/;

/** Whether a line names the old generator as a part of a dependency selector key (above). */
export const isSelectorMention = (line: string): boolean =>
  hasPlace(line, isQuotedSelectorPart) ||
  hasPlace(YAML_KEY_RE.exec(line)?.[1] ?? "", isSelectorPart);

/** A check of the old name at `at` of a line; `segments` splits the line once, when asked. */
type PlaceCheck = (line: string, at: number, segments: () => readonly ValueSegment[]) => boolean;

/** Whether some occurrence of the old name in a line passes a check of its offset. */
function hasPlace(line: string, isPlace: PlaceCheck): boolean {
  let split: readonly ValueSegment[] | undefined;
  const segments = () => {
    split ??= valueSegmentsOf(line);
    return split;
  };
  for (let at = line.indexOf(GENERATOR_COMMAND); at !== -1; ) {
    if (isPlace(line, at, segments)) {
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
const isCommandShape: PlaceCheck = (line, at, segments) => {
  const end = at + GENERATOR_COMMAND.length;
  if (NAME_CHAR_RE.test(line[end] ?? "") || isKey(line, end, DATA_KEY_ENDS)) {
    return false;
  }
  if (followsRunner(line, at, LAUNCHERS)) {
    return true;
  }
  return isValueStart(line, at) && hasArgumentAfter(line, end) && !isProseAfter(segments(), end);
};

/**
 * Whether a line of a structured data file (non-run-files.ts) names the old generator in
 * command shape: a bare package or file name there is data.
 */
export const hasCommandShape = (line: string): boolean => hasPlace(line, isCommandShape);
