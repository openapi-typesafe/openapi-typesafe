import type { HostPart } from "./host-command-texts.js";

/**
 * A string literal of a program or a data file, decoded to the parts its language joins: exact
 * characters with their offsets, and open parts for what the language fills (a template hole, an
 * f-string field, an escape that means another thing in each language). A literal may span
 * lines where its quotes allow it: tripled quotes, and the backquote of JavaScript and Go.
 */

export interface CodeLiteral {
  readonly parts: readonly HostPart[];
  /** The offset after the closing quote. */
  readonly end: number;
}

/** What the letters before a quote say of the literal (`f"…"`, `r'…'`). */
export interface LiteralPrefix {
  readonly isFormat: boolean;
  readonly isRaw: boolean;
  /** Whether a raw literal goes on past `\\"` and keeps both characters, as in Python. */
  readonly keepsQuotes?: boolean;
}

const BACKSLASH = "\\";
const NEWLINE = "\n";
const BACKQUOTE = "`";
const QUOTES = `"'${BACKQUOTE}`;
/** The escapes every host language decodes alike: the character itself, or a blank. */
const EXACT_ESCAPES: ReadonlyMap<string, string> = new Map([
  ...['"', "'", "\\", "`"].map((one) => [one, one] as const),
  ["n", NEWLINE],
  ["t", "\t"],
]);
/** The starts of a hole in any host language, and in an f-string. */
const HOLE_STARTS: readonly string[] = ["$" + "{", "#{"];
const FIELD_START = "{";
const BRACE_CLOSE = "}";
/** A brace of an f-string's own text. */
const DOUBLED_BRACES: readonly string[] = ["{{", "}}"];
const PREFIX_RE = /^[fbru]{1,2}$/i;

/** The prefix that an identifier glued to a quote is, or undefined for another name. */
export const literalPrefix = (name: string): LiteralPrefix | undefined =>
  PREFIX_RE.test(name) ? { isFormat: /f/i.test(name), isRaw: /r/i.test(name) } : undefined;

/** The parts of a literal while it is decoded. */
class PartBuilder {
  readonly parts: HostPart[] = [];
  private text: string[] = [];
  private offsets: number[] = [];

  character(character: string, offset: number): void {
    this.text.push(character);
    this.offsets.push(offset);
  }

  open(offset: number): void {
    this.close();
    this.parts.push({ text: "", offsets: [offset], isOpen: true });
  }

  close(): void {
    if (this.text.length > 0) {
      this.parts.push({ text: this.text.join(""), offsets: this.offsets, isOpen: false });
    }
    this.text = [];
    this.offsets = [];
  }
}

/** The longest hole looked for, so the search from each hole that is not closed stays short. */
const MAX_HOLE = 1000;

/** The end of a hole that opens before `at`: after the brace that closes it, or `at` with none. */
function holeEnd(text: string, at: number, isMultiline: boolean): number {
  let depth = 1;
  let end = at;
  const last = Math.min(text.length, at + MAX_HOLE);
  while (end < last && depth > 0 && (isMultiline || text[end] !== NEWLINE)) {
    depth += text[end] === FIELD_START ? 1 : text[end] === BRACE_CLOSE ? -1 : 0;
    end += 1;
  }
  return depth > 0 ? at : end;
}

/** Where a hole that starts at `at` has its first character, or undefined where none starts. */
function holeStart(text: string, at: number, prefix: LiteralPrefix): number | undefined {
  const start = HOLE_STARTS.find((one) => text.startsWith(one, at));
  if (start !== undefined) {
    return at + start.length;
  }
  const isField = prefix.isFormat && text[at] === FIELD_START && text[at + 1] !== FIELD_START;
  return isField ? at + 1 : undefined;
}

/** Whether a raw literal has an escaped quote or backslash here, which it keeps as written. */
const isKeptPair = (text: string, at: number, { isRaw, keepsQuotes }: LiteralPrefix): boolean =>
  isRaw && keepsQuotes === true && (QUOTES + BACKSLASH).includes(text[at + 1] ?? NEWLINE);

/** Reads the escape at `at` into the parts; gives the offset after it. */
function readEscape(text: string, at: number, built: PartBuilder): number {
  const escaped = text[at + 1] ?? "";
  const exact = EXACT_ESCAPES.get(escaped);
  // An escaped line break joins the lines in every language that allows it.
  if (exact !== undefined) {
    built.character(exact, at + 1);
  } else if (escaped !== NEWLINE) {
    built.open(at);
  }
  return at + 2;
}

/** Whether a string in these quotes may go on over several lines. */
export const mayBeMultiline = (quote: string): boolean => quote.length > 1 || quote === BACKQUOTE;

/**
 * The literal that `quote` opens at `start`, or undefined where it is not closed: on its own line
 * for one quote, anywhere for three quotes or a backquote. A quote that is not closed is no
 * literal (an apostrophe of a text, a Rust lifetime).
 */
export function codeLiteralAt(
  text: string,
  start: number,
  quote: string,
  prefix: LiteralPrefix,
): CodeLiteral | undefined {
  const isMultiline = mayBeMultiline(quote);
  const built = new PartBuilder();
  let at = start + quote.length;
  while (at < text.length && !text.startsWith(quote, at)) {
    const character = text[at] as string;
    if (character === NEWLINE && !isMultiline) {
      return undefined;
    }
    const hole = holeStart(text, at, prefix);
    if (prefix.isFormat && DOUBLED_BRACES.some((one) => text.startsWith(one, at))) {
      built.character(character, at);
      at += 2;
    } else if (character === BACKSLASH && isKeptPair(text, at, prefix)) {
      built.character(character, at);
      built.character(text[at + 1] as string, at + 1);
      at += 2;
    } else if (character === BACKSLASH && !prefix.isRaw) {
      at = readEscape(text, at, built);
    } else if (hole !== undefined) {
      built.open(at);
      at = holeEnd(text, hole, isMultiline);
    } else {
      built.character(character, at);
      at += 1;
    }
  }
  built.close();
  if (built.parts.length === 0) {
    built.parts.push({ text: "", offsets: [start], isOpen: false });
  }
  return at >= text.length ? undefined : { parts: built.parts, end: at + quote.length };
}

const TRIPLE = 3;
export const NO_PREFIX: LiteralPrefix = { isFormat: false, isRaw: false };

/** The quote that opens a string at `at`: tripled first, as Python and Groovy read it. */
export function quoteAt(text: string, at: number): string | undefined {
  const quote = text[at] ?? "";
  if (quote === "" || !QUOTES.includes(quote)) {
    return undefined;
  }
  const tripled = quote.repeat(TRIPLE);
  return quote !== BACKQUOTE && text.startsWith(tripled, at) ? tripled : quote;
}

/** A string of a line of a language the tool does not know, with where it starts. */
export interface PlacedLiteral extends CodeLiteral {
  readonly start: number;
}

/** The strings in single and double quotes of one line, from left to right. */
export function lineLiterals(line: string): PlacedLiteral[] {
  const literals: PlacedLiteral[] = [];
  let at = 0;
  while (at < line.length) {
    const quote = line[at] === BACKQUOTE ? undefined : quoteAt(line, at);
    const literal = quote === undefined ? undefined : codeLiteralAt(line, at, quote, NO_PREFIX);
    if (literal !== undefined) {
      literals.push({ ...literal, start: at });
    }
    // An escape outside a string opens none.
    at = literal?.end ?? at + (line[at] === BACKSLASH ? 2 : 1);
  }
  return literals;
}
