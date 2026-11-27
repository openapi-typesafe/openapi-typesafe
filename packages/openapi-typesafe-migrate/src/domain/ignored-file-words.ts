import { EXPANSION_MASK, maskedExpansion } from "./expansion-masks.js";
import { maskExpansions } from "./make-expansions.js";
import { wordNamesOldPackage } from "./old-package-words.js";
import { unquotedText } from "./shell-word-parts.js";

/**
 * The words of an ignored file that name an old package, read as the words of a listed file are:
 * make's expansions and the shell's references after `$$` are one masked word each
 * (expansion-masks.ts), a quoted part belongs to its word (`"$(X)"/openapi-typescript`), and
 * the word's value, quotes taken off, decides by the rule of the listed files
 * (`wordNamesOldPackage`). Make's text is not a command, so blanks, quotes and make's and the
 * shell's operators part its words (`GEN:=openapi-typescript`). Two places hold their own
 * words, as in a listed file: the text of a call (`$(or $(T),openapi-fetch)`, whose step names
 * the call) and a quoted command line (`'npx openapi-typescript'`, whose step names its word).
 */

/** A character that parts words outside quotes. */
const WORD_BREAK_RE = /[\s=:;,()`{}|&<>]/;
/** What parts the words of the text of a call. */
const CALL_WORD_RE = /[^\s=:;,()'"`{}|&<>]+/g;
const QUOTES: ReadonlySet<string> = new Set(['"', "'"]);
/** A reference of the shell after make's `$$` (`$${X}`, `$$(pwd)`), with no nesting. */
const SHELL_REFERENCE_RE = /\$\$[({][^\s(){}]*[)}]/g;
const DOLLAR = "$";

/** A word of a text: where it starts and ends. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** The text with each make expansion and each shell reference after `$$` masked. */
function maskedText(text: string): string {
  return maskExpansions(text).replace(
    SHELL_REFERENCE_RE,
    (reference) => `${DOLLAR}${maskedExpansion(reference.length - 1)}`,
  );
}

/** Where the word that starts at `start` of the masked text ends: a quoted part is kept whole. */
function wordEnd(masked: string, start: number, end: number): number {
  let at = start;
  while (at < end && !WORD_BREAK_RE.test(masked[at] as string)) {
    const char = masked[at] as string;
    const close = QUOTES.has(char) ? masked.indexOf(char, at + 1) : -1;
    at = QUOTES.has(char) ? (close === -1 || close >= end ? end : close + 1) : at + 1;
  }
  return at;
}

/** The words of the masked text from `start` to `end`. */
function wordsOf(masked: string, { start, end }: Span): Span[] {
  const words: Span[] = [];
  for (let at = start; at < end; ) {
    if (WORD_BREAK_RE.test(masked[at] as string)) {
      at++;
      continue;
    }
    const wordStop = wordEnd(masked, at, end);
    words.push({ start: at, end: wordStop });
    at = wordStop;
  }
  return words;
}

/** The read text: as written, and with its expansions masked at the same offsets. */
interface ReadText {
  readonly written: string;
  readonly masked: string;
}

/** Whether a call in the word names an old package: a word of an expansion's text does. */
function callNamesOldPackage({ written, masked }: ReadText, word: Span): boolean {
  for (let at = word.start; at < word.end; at++) {
    if (masked[at] === EXPANSION_MASK) {
      const callEnd = runEnd(masked, at, word.end);
      const callText = written.slice(at - 1, callEnd);
      if ([...callText.matchAll(CALL_WORD_RE)].some(([piece]) => wordNamesOldPackage(piece))) {
        return true;
      }
      at = callEnd;
    }
  }
  return false;
}

/** Where the masked characters from `from` end. */
function runEnd(masked: string, from: number, end: number): number {
  let at = from;
  while (at < end && masked[at] === EXPANSION_MASK) {
    at++;
  }
  return at;
}

/** The quoted parts of a word, without their quotes. */
function quotedParts(masked: string, word: Span): Span[] {
  const parts: Span[] = [];
  for (let at = word.start; at < word.end; at++) {
    const char = masked[at] as string;
    if (QUOTES.has(char)) {
      const close = masked.indexOf(char, at + 1);
      const end = close === -1 || close >= word.end ? word.end : close;
      parts.push({ start: at + 1, end });
      at = end;
    }
  }
  return parts;
}

/** The first word from `start` to `end` that names an old package, or undefined. */
export function oldPackageWordSpan(text: ReadText, range: Span): Span | undefined {
  for (const word of wordsOf(text.masked, range)) {
    const { value } = unquotedText(text.masked.slice(word.start, word.end));
    if (wordNamesOldPackage(value) || callNamesOldPackage(text, word)) {
      return word;
    }
    const inner = quotedParts(text.masked, word)
      .map((part) => oldPackageWordSpan(text, part))
      .find((found) => found !== undefined);
    if (inner !== undefined) {
      return inner;
    }
  }
  return undefined;
}

/** The first word of a text that names an old package, as the text writes it, or undefined. */
export function oldPackageMentionIn(written: string): Span | undefined {
  const text = { written, masked: maskedText(written) };
  return oldPackageWordSpan(text, { start: 0, end: written.length });
}
