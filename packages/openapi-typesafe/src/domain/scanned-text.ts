import { HIDDEN } from "./url-syntax.js";

/**
 * The text that the free-text redaction of URL secrets reads (free-text-urls.ts, its backstop,
 * the URL starts and the hiding of ranges). It is the only way those modules read the text, so
 * it can count every character they read, from where each read really starts. Tests read the
 * count to check that a scan stays linear in the length of its text, which a clock can not tell
 * on a busy machine (ADR-033). No method gives the text, or a part of it, as a string: a read
 * gives numbers, booleans or another counted text, and a test of those modules checks with the
 * type checker that they read the text in no other way.
 */

/** The characters and items read from one text and what was made from it. */
interface ReadCount {
  count: number;
}

/** A part of a text, from `start` up to `end`. */
export interface TextPart {
  readonly start: number;
  readonly end: number;
}

/** Where a pattern matched: from `index` up to `end`. */
export interface TextMatch {
  readonly index: number;
  readonly end: number;
}

/** A rule of url-syntax.ts that reads two parts of a text as plain text. */
export type TextRule = (first: string, second: string) => boolean;

/**
 * A list of what was found in a scanned text (the URL starts, the hidden ranges), whose reads
 * count with the text's: one for each item read, so a loop that walks it again and again counts
 * too. It has no other way to read its items.
 */
export class ScannedList<T> {
  readonly #items: T[];
  readonly #reads: ReadCount;

  constructor(items: Iterable<T>, reads: ReadCount) {
    this.#items = [...items];
    this.#reads = reads;
  }

  get length(): number {
    return this.#items.length;
  }

  /** Adds `item` at the end of the list. */
  add(item: T): void {
    this.#items.push(item);
  }

  /** The item at `index`, or undefined outside the list; it counts one read. */
  at(index: number): T | undefined {
    this.#reads.count += 1;
    return this.#items[index];
  }
}

/**
 * One character class (`[\s"<>]`), one escaped character (`\?`) or one plain character: a
 * pattern of it matches exactly one character.
 */
const ASCII_SIZE = 128;
const ONE_CHARACTER = /^(?:\[(?:\\.|[^\]\\])*\]|\\.|[^\\[\](){}.*+?^$|])$/;
/**
 * One plain character (`@`), or one escaped character that is no class (`\?`): its first or
 * second group is that character.
 */
const ONE_LITERAL = /^(?:\\([^\da-z])|([^\\[\](){}.*+?^$|]))$/i;

/**
 * A set of characters to search for, made from a global pattern of one character class
 * (`/[\s"<>]/g`). A search for it finds where the first such character is without making a
 * match, and reads exactly up to it.
 */
export class CharacterClass {
  readonly #pattern: RegExp;
  // The one character of a class of one literal (`/@/g`), which `indexOf` finds as the pattern
  // would, without the cost of running it.
  readonly #literal: string | undefined;
  // Whether each ASCII character is in the class, so a test at one place needs no pattern.
  readonly #isAscii = new Uint8Array(ASCII_SIZE);

  constructor(pattern: RegExp) {
    if (!pattern.global || pattern.unicode || !ONE_CHARACTER.test(pattern.source)) {
      // Another pattern may match more than one character, so the place a search finds would
      // be wrong; this is a bug in the caller.
      throw new TypeError(`The pattern /${pattern.source}/ is no global pattern of one character`);
    }
    this.#pattern = pattern;
    const literal = pattern.ignoreCase ? null : ONE_LITERAL.exec(pattern.source);
    this.#literal = literal?.[1] ?? literal?.[2];
    for (let code = 0; code < ASCII_SIZE; code++) {
      this.#isAscii[code] = this.firstIn(String.fromCharCode(code), 0) === 0 ? 1 : 0;
    }
  }

  /** Whether the character at `index` of `text` is in the class; false outside the text. */
  includesAt(text: string, index: number): boolean {
    const code = text.charCodeAt(index);
    if (code < ASCII_SIZE) {
      return this.#isAscii[code] === 1;
    }
    // Not a number outside the text, which is in no class.
    return !Number.isNaN(code) && this.firstIn(text.charAt(index), 0) === 0;
  }

  /** The index of the first character of the class in `text` at or after `from`, or -1. */
  firstIn(text: string, from: number): number {
    if (this.#literal !== undefined) {
      return text.indexOf(this.#literal, from);
    }
    this.#pattern.lastIndex = from;
    return this.#pattern.test(text) ? this.#pattern.lastIndex - 1 : -1;
  }
}

/** A pattern that keeps its place in `lastIndex`, so a search can start where it is asked to. */
function assertSearchable(pattern: RegExp): void {
  if (!(pattern.global || pattern.sticky)) {
    // A pattern without `g` or `y` always searches from the start of the text, so a search
    // with it would read more than it counts; this is a bug in the caller.
    throw new TypeError(`The pattern /${pattern.source}/ needs the g or y flag`);
  }
}

/** A text that counts the characters read from it. */
export class ScannedText {
  readonly #text: string;
  readonly #reads: ReadCount;

  constructor(text: string, reads: ReadCount = { count: 0 }) {
    this.#text = text;
    this.#reads = reads;
  }

  get length(): number {
    return this.#text.length;
  }

  /**
   * The characters read so far from this text and the texts made from it, and the items read
   * from its lists.
   */
  get readCount(): number {
    return this.#reads.count;
  }

  /** A list of what was found in this text, whose reads count with this text's. */
  listOf<T>(items: Iterable<T>): ScannedList<T> {
    return new ScannedList(items, this.#reads);
  }

  /**
   * The first match of `pattern` at or after `from`, or null. A global pattern counts the
   * characters from `from` to the end of the match, or to the end of the text when it finds
   * none; a sticky one counts its match, or one character when it does not match. Each counts
   * one more, so a search that reads nothing still counts. The patterns of url-patterns.ts read
   * a fixed number of characters from each place they are tried at, but for a run that a try
   * can enter only at its start, so the count holds what they read but a fixed factor.
   */
  find(pattern: RegExp, from: number): TextMatch | null {
    assertSearchable(pattern);
    if (from < 0 || from > this.#text.length) {
      return null;
    }
    pattern.lastIndex = from;
    const match = pattern.exec(this.#text);
    const end = match === null ? this.#noMatchEnd(pattern, from) : pattern.lastIndex;
    this.#count(end - from + 1);
    return match === null ? null : { index: match.index, end };
  }

  /**
   * The index of the first character of `characters` at or after `from`, or -1. It counts the
   * characters from `from` to the one it found, or to the end of the text.
   */
  indexOfAny(characters: CharacterClass, from: number): number {
    if (from < 0 || from > this.#text.length) {
      return -1;
    }
    const at = characters.firstIn(this.#text, from);
    this.#count((at === -1 ? this.#text.length : at + 1) - from + 1);
    return at;
  }

  /** Whether the character at `index` is one of `characters`; it counts that character. */
  isAnyAt(characters: CharacterClass, index: number): boolean {
    if (index < 0 || index >= this.#text.length) {
      return false;
    }
    this.#count(1 + 1);
    return characters.includesAt(this.#text, index);
  }

  /** Whether the sticky `pattern` matches at `index`; false outside the text. */
  isAt(pattern: RegExp, index: number): boolean {
    if (!pattern.sticky) {
      // A global pattern would look past `index` for a match; this is a bug in the caller.
      throw new TypeError(`The pattern /${pattern.source}/ needs the y flag`);
    }
    if (index < 0 || index > this.#text.length) {
      return false;
    }
    pattern.lastIndex = index;
    const isMatch = pattern.test(this.#text);
    this.#count((isMatch ? pattern.lastIndex : index) - index + 1);
    return isMatch;
  }

  /** The index of the last `literal` that starts and ends in `start` to `end`, or -1. */
  lastIndexIn(literal: string, start: number, end: number): number {
    this.#count(end - start + 1);
    // The part is read on its own: a search of the whole text could read far past `start`.
    const at = this.#text.slice(start, end).lastIndexOf(literal);
    return at === -1 ? -1 : start + at;
  }

  /** Whether `prefix` stands at `position`; it counts the length of `prefix`. */
  startsWith(prefix: string, position: number): boolean {
    this.#count(prefix.length + 1);
    return this.#text.startsWith(prefix, position);
  }

  /** Whether `rule` holds for two parts of this text, read as plain text; it counts them. */
  holds(rule: TextRule, first: TextPart, second: TextPart): boolean {
    const firstText = this.#text.slice(first.start, first.end);
    const secondText = this.#text.slice(second.start, second.end);
    this.#count(firstText.length + secondText.length + 1);
    return rule(firstText, secondText);
  }

  /**
   * This text with each of the merged `ranges` replaced by `***`, whose reads count with this
   * text's; making it counts this text.
   */
  withHidden(ranges: readonly TextPart[]): ScannedText {
    this.#count(this.#text.length + 1);
    return new ScannedText(hiddenIn(this.#text, ranges), this.#reads);
  }

  #noMatchEnd(pattern: RegExp, from: number): number {
    return pattern.sticky ? from : this.#text.length;
  }

  #count(characters: number): void {
    this.#reads.count += characters;
  }
}

/** `text` with each of the merged `ranges` replaced by `***`. */
function hiddenIn(text: string, ranges: readonly TextPart[]): string {
  let shown = "";
  let shownUpTo = 0;
  for (const range of ranges) {
    shown += `${text.slice(shownUpTo, range.start)}${HIDDEN}`;
    shownUpTo = range.end;
  }
  return `${shown}${text.slice(shownUpTo)}`;
}

/**
 * `message` with the merged ranges that `rangesOf` finds in it shown as `***`: the only way from
 * a plain string to a scan and back, so a scan never holds the text as a string.
 */
export function redactedText(
  message: string,
  rangesOf: (text: ScannedText) => readonly TextPart[],
): string {
  return hiddenIn(message, rangesOf(new ScannedText(message)));
}
