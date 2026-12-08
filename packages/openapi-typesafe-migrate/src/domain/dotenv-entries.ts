/**
 * The entries of a dotenv file (`.env`, `.env.local`) as Node's `util.parseEnv` reads them
 * (`node_dotenv.cc` `ParseContent`), which the `dotenv` package, Docker and Compose follow for
 * the usual lines: `KEY=value` to the end of the line, a `#` that ends an unquoted value, quotes
 * that hold a value over lines, `\n` in double quotes, `export ` before a key. Each entry keeps
 * where its value is written, so a step can name a word of it. An entry is shell-alike when a
 * shell that sources the file sets the same name to the same text (`isShellAlike`): only such
 * an entry may be rewritten by the shell's reading.
 */

/** One `KEY=value` of a dotenv file. */
export interface DotenvEntry {
  readonly name: string;
  /** Where the entry's line starts, and where its value is written: from, to after it. */
  readonly lineStart: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  /** The value as dotenv reads it. */
  readonly value: string;
  /** Whether a shell that sources the file sets the same name to the same text. */
  readonly isShellAlike: boolean;
}

const BLANKS = " \n\t";
const NEWLINE = "\n";
const COMMENT = "#";
const EQUALS = "=";
const DOUBLE_QUOTE = '"';
const QUOTES = new Set(["'", DOUBLE_QUOTE, "`"]);
const EXPORT_PREFIX = "export ";
const ESCAPED_NEWLINE_RE = /\\n/g;
/**
 * A line that sh and dotenv read alike: a shell name, `=` with no blank around it, and a value
 * in single quotes, in double quotes with nothing a shell or dotenv expands, or unquoted with
 * only characters that neither reads; then blanks and a comment after a blank.
 */
const ALIKE_NAME = "([A-Za-z_][A-Za-z0-9_]*)";
const ALIKE_SINGLE = "'([^'\\n\\r]*)'";
const ALIKE_DOUBLE = '"([^"\\\\$`\\n\\r]*)"';
const ALIKE_PLAIN = "([A-Za-z0-9_./:@%+,=-]*)";
const ALIKE_COMMENT = "(?:[ \\t]+(?:#[^\\n\\r]*)?)?";
const ALIKE_VALUE = `(?:${ALIKE_SINGLE}|${ALIKE_DOUBLE}|${ALIKE_PLAIN})`;
const SHELL_ALIKE_RE = new RegExp(
  `^(?:export[ \\t]+)?${ALIKE_NAME}=${ALIKE_VALUE}${ALIKE_COMMENT}$`,
);

/** A text without `\r`, with the offset in the written text of each of its characters. */
interface Stripped {
  readonly text: string;
  readonly offsets: readonly number[];
}

function stripReturns(written: string): Stripped {
  const offsets: number[] = [];
  let text = "";
  for (let index = 0; index < written.length; index += 1) {
    if (written[index] !== "\r") {
      text += written[index];
      offsets.push(index);
    }
  }
  offsets.push(written.length);
  return { text, offsets };
}

/** The first index from `from` whose character is not in `set`, or the length. */
function skipIn(text: string, from: number, set: string): number {
  let index = from;
  while (index < text.length && set.includes(text.charAt(index))) {
    index += 1;
  }
  return index;
}

/** The index after the last character before `end` that is not in `set`, down to `from`. */
function trimEnd(text: string, from: number, end: number, set: string): number {
  let index = end;
  while (index > from && set.includes(text.charAt(index - 1))) {
    index -= 1;
  }
  return index;
}

/** The index after the next newline from `from`, or the length. */
function nextLine(text: string, from: number): number {
  const newline = text.indexOf(NEWLINE, from);
  return newline < 0 ? text.length : newline + 1;
}

/**
 * The next index of a character from an offset, for offsets that never go back: each search
 * starts past the last one found, so all searches of a text read it once.
 */
type FindNext = (char: string, from: number) => number;

function nextFinder(text: string): FindNext {
  const found = new Map<string, number>();
  return (char, from) => {
    const last = found.get(char);
    if (last !== undefined && (last >= from || last < 0)) {
      return last;
    }
    const next = text.indexOf(char, from);
    found.set(char, next);
    return next;
  };
}

/** A value read at `at`: where its text is in the stripped text, its value, and where next. */
interface ReadValue {
  readonly start: number;
  readonly end: number;
  readonly value: string;
  readonly next: number;
}

/** A quoted value, or undefined for one whose quote does not close (read as unquoted). */
function quotedValue(text: string, at: number, find: FindNext): ReadValue | undefined {
  const quote = text.charAt(at);
  const close = find(quote, at + 1);
  if (close < 0) {
    const newline = text.indexOf(NEWLINE, at);
    const end = newline < 0 ? text.length : newline;
    return { start: at, end, value: text.slice(at, end), next: end };
  }
  const raw = text.slice(at + 1, close);
  const value = quote === DOUBLE_QUOTE ? raw.replace(ESCAPED_NEWLINE_RE, NEWLINE) : raw;
  return { start: at + 1, end: close, value, next: nextLine(text, close + 1) };
}

/** An unquoted value: to the end of the line, cut at a `#`, without blanks around it. */
function unquotedValue(text: string, at: number, find: FindNext): ReadValue {
  const newline = text.indexOf(NEWLINE, at);
  const lineEnd = newline < 0 ? text.length : newline;
  const hash = find(COMMENT, at);
  const cut = hash >= 0 && hash < lineEnd ? hash : lineEnd;
  const end = trimEnd(text, at, cut, BLANKS);
  return { start: at, end, value: text.slice(at, end), next: nextLine(text, at) };
}

/** The value after `=` at `at`, or undefined for an empty one at the end of its line. */
function valueAt(text: string, at: number, find: FindNext): ReadValue | undefined {
  if (at >= text.length || text.charAt(at) === NEWLINE) {
    return undefined;
  }
  const start = skipIn(text, at, BLANKS);
  const quoted = QUOTES.has(text.charAt(start)) ? quotedValue(text, start, find) : undefined;
  return quoted ?? unquotedValue(text, start, find);
}

/** The key before `=`, without blanks and `export `; empty for none. */
function keyOf(text: string, from: number, equals: number): string {
  const start = skipIn(text, from, BLANKS);
  const key = text.slice(start, trimEnd(text, start, equals, BLANKS));
  return key.startsWith(EXPORT_PREFIX) ? key.slice(EXPORT_PREFIX.length).trim() : key;
}

/** Whether the line of an entry reads alike in sh and dotenv, with the same value. */
function isShellAlikeLine(
  written: string,
  lineStart: number,
  entry: { name: string; value: string },
) {
  const lineEnd = written.indexOf(NEWLINE, lineStart);
  const line = written.slice(lineStart, lineEnd < 0 ? written.length : lineEnd);
  const match = SHELL_ALIKE_RE.exec(line);
  const body = match?.[2] ?? match?.[3] ?? match?.[4];
  return match?.[1] === entry.name && body === entry.value;
}

/** The entries of a dotenv text, in order; a later entry of a name wins where dotenv reads it. */
export function dotenvEntries(written: string): DotenvEntry[] {
  const { text, offsets } = stripReturns(written);
  const at = (index: number) => offsets[index] ?? written.length;
  const entries: DotenvEntry[] = [];
  const find = nextFinder(text);
  let index = skipIn(text, 0, BLANKS);
  while (index < text.length) {
    const front = text.charAt(index);
    const equals = find(EQUALS, index);
    const newline = text.indexOf(NEWLINE, index);
    if (front === COMMENT || equals < 0 || (newline >= 0 && newline < equals)) {
      index = skipIn(text, nextLine(text, index), BLANKS);
      continue;
    }
    const name = keyOf(text, index, equals);
    const read = valueAt(text, equals + 1, find);
    const lineStart = at(index);
    if (name !== "") {
      const value = read?.value ?? "";
      const span = {
        valueStart: at(read?.start ?? equals + 1),
        valueEnd: at(read?.end ?? equals + 1),
      };
      const isShellAlike = isShellAlikeLine(written, lineStart, { name, value });
      entries.push({ name, lineStart, ...span, value, isShellAlike });
    }
    index = skipIn(text, read?.next ?? equals + 1, BLANKS);
  }
  return entries;
}
