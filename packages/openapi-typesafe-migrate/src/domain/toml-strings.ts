import type { PlacedCharacters } from "./source/embedded-script.js";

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
/** What takes the characters of a value, with where each piece of them is written. */
type Sink = (characters: string, start: number, end: number) => void;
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

/** Decodes the text of a basic string into `sink`; false for an escape TOML has not. */
function decodeBasic(text: string, isMultiLine: boolean, sink: Sink): boolean {
  for (let at = 0; at < text.length; ) {
    if (text[at] !== ESCAPE) {
      sink(text[at] as string, at, at + 1);
      at += 1;
    } else if (isMultiLine && isLineEndingEscape(text, at)) {
      at += 1;
      while (TRIMMED_RE.test(text[at] ?? "")) {
        at += 1;
      }
    } else {
      const decoded = escapeAt(text, at);
      if (decoded === undefined) {
        return false;
      }
      sink(decoded.value, at, decoded.next);
      at = decoded.next;
    }
  }
  return true;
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

/** The closing quote of a one-line literal string, where its line has one. */
function literalClose(text: string, from: number): number | undefined {
  const close = text.indexOf(LITERAL_QUOTE, from);
  const newline = text.indexOf(NEWLINE, from);
  return close !== -1 && (newline === -1 || close < newline) ? close : undefined;
}

/** The written text of a string, between its quotes. */
interface TomlContent {
  readonly start: number;
  readonly close: number;
  /** The offset after the closing quotes. */
  readonly end: number;
  readonly hasEscapes: boolean;
  readonly isMultiLine: boolean;
}

/** The content of a multi-line string whose opener starts at `at`. */
function multiLineAt(text: string, at: number, quote: string): TomlContent | undefined {
  const start = contentStart(text, at + TRIPLE);
  const close = multiLineClose(text, start, quote);
  const hasEscapes = quote === BASIC_QUOTE;
  return close === undefined
    ? undefined
    : { start, close, end: close + TRIPLE, hasEscapes, isMultiLine: true };
}

/** The content of the string that starts at `at` (its first quote), if it ends. */
function contentAt(text: string, at: number): TomlContent | undefined {
  const quote = text[at] ?? "";
  if (text.startsWith(quote.repeat(TRIPLE), at)) {
    return multiLineAt(text, at, quote);
  }
  const hasEscapes = quote !== LITERAL_QUOTE;
  const close = hasEscapes ? basicClose(text, at + 1) : literalClose(text, at + 1);
  return close === undefined
    ? undefined
    : { start: at + 1, close, end: close + 1, hasEscapes, isMultiLine: false };
}

/** Reads the string that starts at `at` (its first quote); undefined where it is not valid. */
export function tomlStringAt(text: string, at: number): TomlString | undefined {
  const content = contentAt(text, at);
  if (content === undefined) {
    return undefined;
  }
  const { start, close, end, hasEscapes, isMultiLine } = content;
  const written = text.slice(start, close);
  if (!hasEscapes) {
    return { value: written, end };
  }
  let value = "";
  const isValid = decodeBasic(written, isMultiLine, (characters) => {
    value += characters;
  });
  return isValid ? { value, end } : undefined;
}

/**
 * The value of the string that starts at `at`, each character with where the file writes it. A
 * line break of the file is one line feed, as a TOML parser gives it.
 */
export function tomlCharacters(text: string, at: number): PlacedCharacters {
  const placed = { characters: [] as string[], offsets: [] as number[], ends: [] as number[] };
  const content = contentAt(text, at);
  const { start = at, close = at, hasEscapes = false, isMultiLine = false } = content ?? {};
  const add: Sink = (characters, from, end) => {
    const isBreakStart = characters === CARRIAGE_RETURN && text[start + from + 1] === NEWLINE;
    // Code units, as every offset of a text counts them.
    for (const character of isBreakStart ? [] : characters.split("")) {
      placed.characters.push(character);
      placed.offsets.push(start + from);
      placed.ends.push(start + end);
    }
  };
  const written = text.slice(start, close);
  if (hasEscapes) {
    decodeBasic(written, isMultiLine, add);
  } else {
    for (let index = 0; index < written.length; index += 1) {
      add(written[index] as string, index, index + 1);
    }
  }
  return { text: placed.characters.join(""), offsets: placed.offsets, ends: placed.ends };
}

/** Whether a character opens a TOML string. */
export const isTomlQuote = (character: string | undefined): boolean =>
  character === BASIC_QUOTE || character === LITERAL_QUOTE;
