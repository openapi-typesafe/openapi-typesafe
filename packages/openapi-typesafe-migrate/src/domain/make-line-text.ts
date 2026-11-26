/**
 * The text of a Makefile line as GNU make scans it (read.c): logical lines that a backslash
 * continues, the `#` that starts a comment, the words between blanks, and the variable
 * definitions (`NAME := value`). Make skips the text of a reference (`$(…)`, `${…}`) when it
 * looks for a `:` or an `=`, so `$(subst :,=,$(X))` is one word.
 */

import { NO_WORK_METER, type WorkMeter } from "./work-meter.js";

const LINE_BREAK = "\n";
const BACKSLASH = "\\";
const COMMENT = "#";
const DOLLAR = "$";
const BLANKS: ReadonlySet<string> = new Set([" ", "\t"]);
/** What make splits the words of its own lines at: C's `isspace`. */
const WORD_SEPARATORS: ReadonlySet<string> = new Set([...BLANKS, LINE_BREAK, "\r", "\v", "\f"]);
const CLOSING: Readonly<Record<string, string>> = { "(": ")", "{": "}" };

/** A part of a text: from `start` up to, not including, `end`. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** A word of a line and where it starts. */
export interface MakeWord {
  readonly text: string;
  readonly start: number;
}

export const isBlank = (char: string | undefined): boolean =>
  char !== undefined && BLANKS.has(char);

/** Whether the character at `index` follows an odd number of backslashes, which escape it. */
function isEscaped(text: string, from: number, index: number): boolean {
  let count = 0;
  for (let at = index - 1; at >= from && text[at] === BACKSLASH; at--) {
    count++;
  }
  return count % 2 === 1;
}

/**
 * Where the logical line that starts at `start` ends, before `limit`: a `\` continues it. The
 * meter gets the characters the search for its line break passes over.
 */
export function logicalLineEnd(
  text: string,
  start: number,
  limit: number,
  meter: WorkMeter = NO_WORK_METER,
): number {
  let end = text.indexOf(LINE_BREAK, start);
  while (end !== -1 && end < limit && isEscaped(text, start, end)) {
    end = text.indexOf(LINE_BREAK, end + 1);
  }
  meter.add((end === -1 ? text.length : end) - start);
  return end === -1 || end > limit ? limit : end;
}

/**
 * Where the comment of a line starts (a `#` that no backslash escapes), or `end` for none. The
 * meter gets the characters the search passes over.
 */
export function commentStart(
  text: string,
  start: number,
  end: number,
  meter: WorkMeter = NO_WORK_METER,
): number {
  // The search stays inside the line: a search to the end of the text at every line takes time
  // that grows with the square of a file without comments.
  let index = start;
  while (index < end && !(text[index] === COMMENT && !isEscaped(text, start, index))) {
    index++;
  }
  meter.add(index - start);
  return index;
}

/**
 * Whether the character at `index` of a logical line continues it: a backslash before a line
 * break, or that line break. Make joins a continued line with a blank before it reads its own
 * lines (read.c `collapse_continuations`), so `-include\` then `mk/local.mk` is an include.
 */
export const isContinuation = (text: string, index: number): boolean =>
  text[index] === LINE_BREAK || (text[index] === BACKSLASH && text[index + 1] === LINE_BREAK);

/** Whether the character at `index` of a logical line is a blank or a continuation. */
export const isLineBlank = (text: string, index: number): boolean =>
  isBlank(text[index]) || isContinuation(text, index);

/** The first index at or after `from` that is not a blank or a continuation, or `end`. */
export function skipBlanks(text: string, from: number, end: number): number {
  let index = from;
  while (index < end && isLineBlank(text, index)) {
    index++;
  }
  return index;
}

/** Where the reference that starts with the `$` at `index` ends, or `index + 1` for `$$`, `$X`. */
export function referenceEnd(text: string, index: number, end: number): number {
  const open = text[index + 1] ?? "";
  const close = CLOSING[open];
  if (close === undefined) {
    return Math.min(index + 2, end);
  }
  let depth = 0;
  for (let at = index + 1; at < end; at++) {
    if (text[at] === open) {
      depth++;
    } else if (text[at] === close && --depth === 0) {
      return at + 1;
    }
  }
  return end;
}

/** The first index of one of `chars` outside references, from `from` up to `end`, or -1. */
export function findOutsideReferences(
  text: string,
  range: TextRange,
  chars: ReadonlySet<string>,
): number {
  for (let index = range.start; index < range.end; ) {
    const char = text[index] as string;
    if (char === DOLLAR) {
      index = referenceEnd(text, index, range.end);
    } else if (chars.has(char)) {
      return index;
    } else {
      index++;
    }
  }
  return -1;
}

/**
 * Whether the character at `index` splits make's words. Make reads a backslash and the line
 * break it continues as a blank in its own lines, so the backslash splits words too.
 */
export const isWordSeparator = (text: string, index: number): boolean =>
  WORD_SEPARATORS.has(text[index] ?? "") ||
  (text[index] === BACKSLASH && text[index + 1] === LINE_BREAK);

/** The first index at or after `from` that is not a word separator, or `end`. */
function skipSeparators(text: string, from: number, end: number): number {
  let index = from;
  while (index < end && isWordSeparator(text, index)) {
    index++;
  }
  return index;
}

/**
 * The words of a part of a line, split outside references at the characters that C's `isspace`
 * gives (make's `MAP_SPACE`): blanks, a CR that no LF follows, and a continued line break.
 */
export function makeWords(text: string, { start, end }: TextRange): MakeWord[] {
  const words: MakeWord[] = [];
  let index = skipSeparators(text, start, end);
  while (index < end) {
    const wordStart = index;
    while (index < end && !isWordSeparator(text, index)) {
      index = text[index] === DOLLAR ? referenceEnd(text, index, end) : index + 1;
    }
    words.push({ text: text.slice(wordStart, index), start: wordStart });
    index = skipSeparators(text, index, end);
  }
  return words;
}

const CONTINUATION = `${BACKSLASH}${LINE_BREAK}`;
const JOINED_BLANK = " ";

/** The index after the blanks that start `text`. */
function leadingBlanksEnd(text: string): number {
  let index = 0;
  while (BLANKS.has(text.charAt(index))) {
    index++;
  }
  return index;
}

/** The index where the blanks that end `text` start. */
function trailingBlanksStart(text: string): number {
  let index = text.length;
  while (index > 0 && BLANKS.has(text.charAt(index - 1))) {
    index--;
  }
  return index;
}

/**
 * The text with each backslash line break and the blanks around it read as one blank, as make
 * reads them in a value or a `define` line. Each piece between two breaks is read once: a
 * regular expression (`[ \t]*\\\n[ \t]*`) reads a long blank run again from each blank.
 */
export function withContinuationsAsBlanks(text: string): string {
  const pieces = text.split(CONTINUATION);
  const last = pieces.length - 1;
  return pieces
    .map((piece, index) => {
      const start = index === 0 ? 0 : leadingBlanksEnd(piece);
      const end = index === last ? piece.length : trailingBlanksStart(piece);
      return piece.slice(start, Math.max(start, end));
    })
    .join(JOINED_BLANK);
}
