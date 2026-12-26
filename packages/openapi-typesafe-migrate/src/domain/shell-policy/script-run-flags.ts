import { opened, withItems } from "../closed-set.js";
import { type PassedFlags, passedFlags } from "./caller-arguments.js";

/**
 * The places where a project file runs a script by its path (`sh gen.sh -it` in a package.json
 * script, a recipe or a CI step) or calls a function of a sourced file by its name (`f -it`
 * after `. ./lib.sh`), with the words written after it up to the end of its command (ADR-048,
 * seventeenth review). A script's `$1` or `"$@"`, or a function's, gets its step at each such
 * place that passes old flags or words the tool does not see, so the step names the file and the
 * line where the flag is written. They are not renamed there: the text is read as plain words.
 */

/** A place that runs a script or calls a function, and what its words pass on. */
export interface CallerSite {
  /** The file and the line: `package.json:3`. */
  readonly location: string;
  /** The old flags of its words: closed where every word is written as it is. */
  readonly passed: PassedFlags;
  /** Whether it passes on all of its own words (`sh gen.sh "$@"`). */
  readonly isForwarding: boolean;
  /**
   * The function whose body holds a forwarding site (`f1() { f2 "$@"; }`): its own callers give
   * the words (round 24), so they are read in its place.
   */
  readonly forwardedBy?: string;
}

/** The characters of a name, which a longer name has around the one looked for. */
const NAME_CHARACTER_RE = /[A-Za-z0-9._-]/;
/** Where the command that runs the name ends: a shell operator, a quote, or the line's end. */
const COMMAND_END_RE = /[;&|`"'()\n\r]/;
const BLANKS_RE = /\s+/;
/** A word that passes on all the words of its script or function: `"$@"`, `$*`. */
const ALL_WORDS_RE = /^"?\$\{?[@*]\}?"?$/;
const NEWLINE = "\n";
const QUOTE_CHARACTERS = "\"'";
const QUOTED_ALL_WORDS_RE = /"\$\{?[@*]\}?"/g;
const ALL_WORDS = "$@";
const MAKE_REFERENCE_RE = /\$\(([A-Za-z_]\w*)\)/g;
const BRACED_NAME = "$${$1}";

/** What follows the quote that closes the string holding a command, or a key: its end. */
const HOLDER_END_RE = /^\s*(?:$|[,:}\])])/;

/** The words read after a name, and whether its command goes on past a quote unread. */
interface ReadWords {
  readonly words: readonly string[];
  /** Whether the reading stopped at a quote inside the command (`sh gen.sh '-it -x'`). */
  readonly isCut: boolean;
}

/** The words after an occurrence of a name, up to its command's end on that line. */
function wordsAfter(text: string, end: number): ReadWords {
  const lineEnd = text.indexOf(NEWLINE, end);
  // A quoted `"$@"` is one word, not the end of the command its quotes would close.
  const rest = text.slice(end, lineEnd < 0 ? undefined : lineEnd);
  // A make reference `$(ARGS)` is one word, not a subshell its parenthesis would open.
  const line = rest.replace(QUOTED_ALL_WORDS_RE, ALL_WORDS).replace(MAKE_REFERENCE_RE, BRACED_NAME);
  const stop = line.search(COMMAND_END_RE);
  const command = stop < 0 ? line : line.slice(0, stop);
  const isQuote = stop >= 0 && QUOTE_CHARACTERS.includes(line[stop] as string);
  const isCut = isQuote && !HOLDER_END_RE.test(line.slice(stop + 1));
  return { words: command.split(BLANKS_RE).filter((word) => word !== ""), isCut };
}

/** A word that is one variable: `$ARGS`, `${ARGS}`, a make `$(ARGS)`. */
const VARIABLE_WORD_RE = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\}|\(([A-Za-z_]\w*)\))$/;
const QUOTES_RE = /["']/g;
const ASSIGN = "=";
/** The characters of make's assignment operators before their `=` (`:=`, `?=`, `+=`, `!=`). */
const OPERATOR_CHARACTERS = ":?+!";

/** A name with the operator characters before its `=` taken off its end. */
function withoutOperator(word: string): string {
  let end = word.length;
  while (end > 0 && OPERATOR_CHARACTERS.includes(word[end - 1] as string)) {
    end -= 1;
  }
  return word.slice(0, end);
}
/** The words that may come before an assigned name: `export`, make's `override`, `local`. */
const DECLARERS: ReadonlySet<string> = new Set([
  ...["export", "override", "local", "readonly", "declare"],
]);

/**
 * The words the assignments of a variable in a text give it (`ARGS = -it` in a Makefile,
 * `ARGS="-it"` in a script), split at blanks: the old flags a use of it may pass are named.
 */
function assignedWords(text: string, name: string): string[] {
  return text.split(NEWLINE).flatMap((line) => {
    const [head, ...rest] = line.split(ASSIGN);
    const words = (head ?? "").trim().split(BLANKS_RE);
    const target = withoutOperator(words.at(-1) ?? "");
    const isAssignment =
      rest.length > 0 && target === name && words.slice(0, -1).every((w) => DECLARERS.has(w));
    return isAssignment ? rest.join(ASSIGN).replace(QUOTES_RE, "").split(BLANKS_RE) : [];
  });
}

/** A site from the words after a name; the values of a variable word name their old flags. */
function siteOf(location: string, words: readonly string[], text: string): CallerSite {
  const passed = passedFlags(words.filter((word) => !ALL_WORDS_RE.test(word)));
  const isForwarding = words.some((word) => ALL_WORDS_RE.test(word));
  const assigned = words.flatMap((word) => {
    const match = VARIABLE_WORD_RE.exec(word);
    const name = match?.[1] ?? match?.[2] ?? match?.[3];
    return name === undefined ? [] : assignedWords(text, name);
  });
  const flags = withItems(passed, [...new Set([...passed.items, ...passedFlags(assigned).items])]);
  // A forwarding site passes the words of its own callers, which are followed in turn.
  const site = isForwarding ? opened(flags, "no-visible-caller") : flags;
  return { location, passed: site, isForwarding };
}

/** A function header: `name() {`, `function name {`, `function name() {`. */
const FUNCTION_HEADER_RE =
  /(?:^|[\s;&|(])(?:function[ \t]+([A-Za-z_][\w-]*)|([A-Za-z_][\w-]*)[ \t]*\(\s*\))[ \t]*\{/g;
const OPEN_BRACE = "{";
const CLOSE_BRACE = "}";

/** The braces still open from `from` to `to`: above zero inside a body opened at `from`. */
function openBraces(text: string, from: number, to: number): number {
  let depth = 0;
  for (let at = from; at < to; at += 1) {
    depth += text[at] === OPEN_BRACE ? 1 : text[at] === CLOSE_BRACE ? -1 : 0;
  }
  return depth;
}

/** The name of the function whose body holds the place `at`, or undefined. */
function enclosingFunction(text: string, at: number): string | undefined {
  let found: string | undefined;
  for (const match of text.slice(0, at).matchAll(FUNCTION_HEADER_RE)) {
    const brace = match.index + match[0].length - 1;
    found = openBraces(text, brace, at) > 0 ? (match[1] ?? match[2]) : found;
  }
  return found;
}

/** `()` after a name, which defines a function of it: `f() {`, `f () {`. */
const DEFINITION_AFTER_RE = /^[ \t]*\([ \t]*\)/;
const FUNCTION_KEYWORD_RE = /\bfunction[ \t]+$/;
/** How far back the `function` keyword before a name is looked for. */
const KEYWORD_WINDOW = "function  ".length;
/** How far after a name its `()` is looked for: a few blanks around the parentheses. */
const PARENTHESES_WINDOW = " (  ) ".length * 2;

/** Whether the name between `start` and `end` is defined there, not called. */
function isDefinitionAt(text: string, start: number, end: number): boolean {
  const after = text.slice(end, end + PARENTHESES_WINDOW);
  const before = text.slice(Math.max(0, start - KEYWORD_WINDOW), start);
  return DEFINITION_AFTER_RE.test(after) || FUNCTION_KEYWORD_RE.test(before);
}

/** What may stand before an element of a list of words: its opening bracket or a comma. */
const LIST_SEPARATORS = "[,";
const BLANK_RE = /\s/;

/** The last character before `at` that is no blank, or "". */
function lastNonBlank(text: string, at: number): string {
  let index = at - 1;
  while (index >= 0 && BLANK_RE.test(text[index] as string)) {
    index -= 1;
  }
  return index < 0 ? "" : (text[index] as string);
}

/**
 * Whether the name at `start`..`end` ends a quoted element of a list of words (`srcs =
 * ["gen.sh"]` in a Bazel file, `["bash", "gen.sh", "-it"]`): the words of its run are other
 * elements, or a rule's `args`, which the tool did not read after the name.
 */
function isListElementAt(text: string, start: number, end: number): boolean {
  const quote = text[end] ?? "";
  if (quote === "" || !QUOTE_CHARACTERS.includes(quote)) {
    return false;
  }
  const opening = text.lastIndexOf(quote, start - 1);
  const isOneLine = opening >= 0 && !text.slice(opening, start).includes(NEWLINE);
  return isOneLine && LIST_SEPARATORS.includes(lastNonBlank(text, opening) || NEWLINE);
}

/** The programs that append words they read from their input to the command they run. */
const INPUT_APPENDERS: ReadonlySet<string> = new Set(["xargs", "parallel"]);
/** `find`'s options that run a command, which `+` ends with the found paths appended. */
const FIND_RUNNERS: ReadonlySet<string> = new Set(["-exec", "-execdir"]);
const APPENDED_PATHS = "+";
/** The characters that end a command before a name: shell operators and line ends. */
const COMMAND_STARTS = ";&|`()\n\r";

/** The index of the last command end before `at`, or -1. */
function commandStart(text: string, at: number): number {
  let index = at - 1;
  while (index >= 0 && !COMMAND_STARTS.includes(text[index] as string)) {
    index -= 1;
  }
  return index;
}

/**
 * The edge of a site whose program appends words the site does not write (`… | xargs bash
 * gen.sh`, `parallel bash gen.sh ::: …`, `find -exec bash gen.sh {} +`): the words the script
 * gets are not all read, so its callers are open. Undefined where the written words are all.
 */
function appendedEdge(text: string, at: number, after: ReadWords) {
  const before = text.slice(commandStart(text, at) + 1, at).split(BLANKS_RE);
  const programs = before.map((word) => word.slice(word.lastIndexOf("/") + 1));
  const isAppended =
    programs.some((program) => INPUT_APPENDERS.has(program)) ||
    (before.some((word) => FIND_RUNNERS.has(word)) && after.words.includes(APPENDED_PATHS));
  return isAppended ? ("open-words" as const) : undefined;
}

/** How a file's text is read for its caller sites. */
export interface SiteReading {
  /**
   * Whether a name that ends an element of a list of words is a site the tool did not read
   * (above). A manifest's lists are data (`"files": ["gen.sh"]`); its scripts are read whole.
   */
  readonly hasWordLists: boolean;
}

/** The places of `text` (the file at `path`) that run `name`, written whole. */
export function callerSitesIn(
  text: string,
  path: string,
  name: string,
  reading: SiteReading = { hasWordLists: true },
): CallerSite[] {
  const sites: CallerSite[] = [];
  let line = 1;
  let counted = 0;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = at === 0 ? "" : (text[at - 1] as string);
    const after = text[at + name.length] ?? "";
    if (
      NAME_CHARACTER_RE.test(before) ||
      NAME_CHARACTER_RE.test(after) ||
      isDefinitionAt(text, at, at + name.length)
    ) {
      continue;
    }
    for (let next = text.indexOf(NEWLINE, counted); next >= 0 && next < at; ) {
      line += 1;
      counted = next + 1;
      next = text.indexOf(NEWLINE, counted);
    }
    const readWords = wordsAfter(text, at + name.length);
    const read = siteOf(`${path}:${line}`, readWords.words, text);
    const isListed = reading.hasWordLists && isListElementAt(text, at, at + name.length);
    const edge = readWords.isCut || isListed ? "unread-site" : appendedEdge(text, at, readWords);
    const site = edge === undefined ? read : { ...read, passed: opened(read.passed, edge) };
    const forwardedBy = site.isForwarding ? enclosingFunction(text, at) : undefined;
    sites.push(forwardedBy === undefined ? site : { ...site, forwardedBy });
  }
  return sites;
}
