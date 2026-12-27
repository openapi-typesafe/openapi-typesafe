/**
 * The strings of TOML (round 25), read as TOML 1.0 and 1.1 write them: basic `"…"` with
 * escapes, literal `'…'`, multi-line basic `"""…"""` (a first line break dropped, a `\` at a
 * line's end eats the blanks after it) and multi-line literal `'''…'''`. The value is decoded,
 * so `"openapi-typescript"` is the old name. A string that does not end, or an escape TOML
 * has not, makes the read fail (undefined), and the reader then reads no further.
 */

/** A string read: its decoded value, and where its text ends (after the closing quotes). */
export interface TomlString {
  readonly value: string;
  readonly end: number;
}

const BASIC_QUOTE = '"';
const LITERAL_QUOTE = "'";
const TRIPLE = 3;
const ESCAPE = "\\";
const NEWLINE = "\n";
const CARRIAGE_RETURN = "\r";
/** The escapes of one character. */
const SIMPLE_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["b", "\b"],
  ["t", "\t"],
  ["n", "\n"],
  ["f", "\f"],
  ["r", "\r"],
  ["e", "\u001b"],
  ['"', '"'],
  ["\\", "\\"],
]);
/** The escapes of a code point, by their letter, with the count of hex digits after it. */
const CODE_ESCAPES: ReadonlyMap<string, number> = new Map([
  ["x", 2],
  ["u", 4],
  ["U", 8],
]);
const HEX_RE = /^[0-9A-Fa-f]+$/;
const HEX_BASE = 16;
/** Blanks and line breaks that a line-ending backslash eats in a multi-line basic string. */
const TRIMMED_RE = /[ \t\r\n]/;
const LINE_BLANKS_RE = /[ \t]/;

/** The text after a multi-line opener: a line break right after it is not part of the value. */
function contentStart(text: string, at: number): number {
  if (text[at] === NEWLINE) {
    return at + 1;
  }
  return text.startsWith(`${CARRIAGE_RETURN}${NEWLINE}`, at) ? at + 2 : at;
}

/** The index of the closing quotes of a multi-line string; up to two more quotes are its own. */
function multiLineClose(text: string, from: number, quote: string): number | undefined {
  const close = text.indexOf(quote.repeat(TRIPLE), from);
  if (close === -1) {
    return undefined;
  }
  let end = close;
  while (end - close < 2 && text[end + TRIPLE] === quote) {
    end += 1;
  }
  return end;
}

/** Whether a backslash at `at` ends its line (blanks between): it eats the blanks after it. */
function isLineEndingEscape(text: string, at: number): boolean {
  let next = at + 1;
  while (LINE_BLANKS_RE.test(text[next] ?? "")) {
    next += 1;
  }
  return text[next] === NEWLINE || text.startsWith(`${CARRIAGE_RETURN}${NEWLINE}`, next);
}

/** One escape at `at` of a basic string: its value and the index after it; undefined if bad. */
function escapeAt(text: string, at: number): { value: string; next: number } | undefined {
  const letter = text[at + 1] ?? "";
  const simple = SIMPLE_ESCAPES.get(letter);
  if (simple !== undefined) {
    return { value: simple, next: at + 2 };
  }
  const digits = CODE_ESCAPES.get(letter);
  const hex = digits === undefined ? "" : text.slice(at + 2, at + 2 + digits);
  if (digits === undefined || hex.length !== digits || !HEX_RE.test(hex)) {
    return undefined;
  }
  const code = Number.parseInt(hex, HEX_BASE);
  return code > 0x10ffff ? undefined : { value: String.fromCodePoint(code), next: at + 2 + digits };
}

/** The decoded value of the text of a basic string; undefined for an escape TOML has not. */
function decodedBasic(text: string, isMultiLine: boolean): string | undefined {
  let value = "";
  for (let at = 0; at < text.length; ) {
    if (text[at] !== ESCAPE) {
      value += text[at];
      at += 1;
    } else if (isMultiLine && isLineEndingEscape(text, at)) {
      at += 1;
      while (TRIMMED_RE.test(text[at] ?? "")) {
        at += 1;
      }
    } else {
      const decoded = escapeAt(text, at);
      if (decoded === undefined) {
        return undefined;
      }
      value += decoded.value;
      at = decoded.next;
    }
  }
  return value;
}

/** The end of a one-line basic string's text (its closing quote), past escaped quotes. */
function basicClose(text: string, from: number): number | undefined {
  for (let at = from; at < text.length; at += 1) {
    const character = text[at];
    if (character === NEWLINE) {
      return undefined;
    }
    if (character === ESCAPE) {
      at += 1;
    } else if (character === BASIC_QUOTE) {
      return at;
    }
  }
  return undefined;
}

/** Reads a multi-line string whose opener starts at `at`. */
function multiLineAt(text: string, at: number, quote: string): TomlString | undefined {
  const start = contentStart(text, at + TRIPLE);
  const close = multiLineClose(text, start, quote);
  if (close === undefined) {
    return undefined;
  }
  const raw = text.slice(start, close);
  const value = quote === BASIC_QUOTE ? decodedBasic(raw, true) : raw;
  return value === undefined ? undefined : { value, end: close + TRIPLE };
}

/** Reads the string that starts at `at` (its first quote); undefined where it is not valid. */
export function tomlStringAt(text: string, at: number): TomlString | undefined {
  const quote = text[at] ?? "";
  if (text.startsWith(quote.repeat(TRIPLE), at)) {
    return multiLineAt(text, at, quote);
  }
  if (quote === LITERAL_QUOTE) {
    const close = text.indexOf(LITERAL_QUOTE, at + 1);
    const newline = text.indexOf(NEWLINE, at + 1);
    const isClosed = close !== -1 && (newline === -1 || close < newline);
    return isClosed ? { value: text.slice(at + 1, close), end: close + 1 } : undefined;
  }
  const close = basicClose(text, at + 1);
  const value = close === undefined ? undefined : decodedBasic(text.slice(at + 1, close), false);
  return close === undefined || value === undefined ? undefined : { value, end: close + 1 };
}

/** Whether a character opens a TOML string. */
export const isTomlQuote = (character: string | undefined): boolean =>
  character === BASIC_QUOTE || character === LITERAL_QUOTE;
