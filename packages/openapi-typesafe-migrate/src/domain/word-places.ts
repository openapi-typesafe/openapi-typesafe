import { unquotedParts } from "./shell-invocations/script-text.js";
import { lexShell, wordsOf } from "./shell-lexer/shell-lexer.js";
import type { ShellWord } from "./shell-word-parts.js";
import { sourceEnd, sourceOffset } from "./source/source-map.js";
import type { Span } from "./source/span.js";

/**
 * Where the words of a text read again as a command line are written. A shell reads the value
 * of `GEN="npx "openapi-typescript` and the command line of `sh -c "…"` after quote removal, so
 * their words are read from that text, and each character of a word keeps the offset in the file
 * where it is written. A word whose characters are in one piece is edited where it is written;
 * an edit of characters that quotes or escapes split (`open"api"-typescript`) has no single
 * place, so it is not made, and the old name is reported.
 */

/**
 * A text that is read as a command line, and where the file writes each character: from its
 * offset to its end, which is past the whole escape that writes a decoded one (`\x74`).
 */
export interface PlacedText {
  readonly text: string;
  readonly offsets: readonly number[];
  readonly ends: readonly number[];
}

/**
 * Where a word is written: from its first character to after its last, and for a word whose
 * characters are not in one piece of the text (`sh -c 'a'"'"'b'`), the offset of each. A word
 * that make builds from pieces written in different places (a pasted value ends inside it) has
 * the span of each piece as `pieces`, so a step names each where it is written.
 */
export interface WordSpan {
  readonly start: number;
  readonly end: number;
  readonly written?: readonly number[];
  readonly pieces?: readonly Span[];
}

/** Where a word is written: its span, and the offset of each character when it is not one piece. */
export const wordSpanOf = ({ start, end, written }: WordSpan): WordSpan =>
  written === undefined ? { start, end } : { start, end, written };

/** The offset in the file of the character at `index` of a word's raw text. */
export const writtenOffset = (word: ShellWord, index: number): number =>
  word.written?.[index] ?? word.start + index;

/** Where the character at `index` of a word's raw text ends in the file: past its escape. */
export const writtenEnd = (word: ShellWord, index: number): number =>
  word.writtenEnds?.[index] ?? writtenOffset(word, index) + 1;

/**
 * Where a word is written, from its first character to past the escape of its last: a step
 * names it by that text of the file (`$'\x2dit'`, not the characters it decodes to).
 */
export const writtenSpanOf = (word: ShellWord): WordSpan =>
  word.written === undefined
    ? { start: word.start, end: word.end }
    : { start: writtenOffset(word, 0), end: writtenEnd(word, word.raw.length - 1) };

/** The text of a word's raw characters from `from`, placed where they are written. */
export function rawText(word: ShellWord, from: number, text: string): PlacedText {
  const offsets = Array.from(text, (_, index) => writtenOffset(word, from + index));
  return { text, offsets, ends: Array.from(text, (_, index) => writtenEnd(word, from + index)) };
}

/**
 * The raw text of a word from `from` after quote removal, as the shell reads it, placed where
 * each character that the quotes and escapes keep is written.
 */
export function unquotedRawText(word: ShellWord, from: number): PlacedText {
  const [lexed] = wordsOf(lexShell({ text: word.raw }).tokens);
  if (lexed === undefined) {
    return rawText(word, from, word.raw.slice(from));
  }
  const { text, map } = unquotedParts(word.raw, lexed.parts, from);
  const offsets = Array.from(text, (_, index) => writtenOffset(word, sourceOffset(map, index)));
  // A decoded character ends where the last character of its escape in `raw` ends.
  const ends = Array.from(text, (_, index) => writtenEnd(word, sourceEnd(map, index + 1) - 1));
  return { text, offsets, ends };
}

/** A word read from a placed text, placed in the file. */
export function placedWord(word: ShellWord, { offsets, ends }: PlacedText): ShellWord {
  const at = (index: number): number => writtenOffset(word, index);
  const written = Array.from(word.raw, (_, index) => offsets[at(index)] as number);
  const writtenEnds = Array.from(word.raw, (_, index) => ends[at(index)] as number);
  const start = written[0] ?? (offsets[word.start] as number);
  const end = writtenEnds.at(-1) ?? start;
  const placed = { start, end, value: word.value, raw: word.raw };
  return isInOnePiece(written, writtenEnds) ? placed : { ...placed, written, writtenEnds };
}

/** Whether characters are written one after another, each as one character of the file. */
function isInOnePiece(offsets: readonly number[], ends: readonly number[]): boolean {
  const [start] = offsets;
  return offsets.every(
    (offset, index) => offset === (start as number) + index && ends[index] === offset + 1,
  );
}

/** A word found in a part of a text that starts at `offset` of the whole text. */
export function movedWord(word: ShellWord, offset: number): ShellWord {
  const moved = { ...word, start: word.start + offset, end: word.end + offset };
  if (word.written === undefined) {
    return moved;
  }
  const written = word.written.map((at) => at + offset);
  const writtenEnds = word.writtenEnds?.map((at) => at + offset);
  return writtenEnds === undefined ? { ...moved, written } : { ...moved, written, writtenEnds };
}

/**
 * Where `length` characters of a word's raw text from `from` are written, in one piece: each
 * one character of the file right after the one before, so a decoded one has no place.
 */
export function writtenSpan(
  word: ShellWord,
  from: number,
  length: number,
): { readonly start: number; readonly end: number } | undefined {
  const indices = Array.from({ length }, (_, index) => from + index);
  const offsets = indices.map((index) => writtenOffset(word, index));
  const ends = indices.map((index) => writtenEnd(word, index));
  return spanOfPiece(offsets, ends);
}

/** The span of characters written in one piece, one file character each, or undefined. */
function spanOfPiece(offsets: readonly number[], ends: readonly number[]): Span | undefined {
  const [start] = offsets;
  return start === undefined || !isInOnePiece(offsets, ends)
    ? undefined
    : { start, end: start + offsets.length };
}

/**
 * Where the first `length` characters of a placed text are written, in one piece: each one
 * character of the file, so a flag that ends with a decoded one (`$'-i\x74'`) has no place.
 */
export function placedSpan(
  { offsets, ends }: PlacedText,
  length: number,
): { readonly start: number; readonly end: number } | undefined {
  return offsets.length < length
    ? undefined
    : spanOfPiece(offsets.slice(0, length), ends.slice(0, length));
}
