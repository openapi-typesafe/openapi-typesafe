import { EXPANSION_MASK, maskedExpansion } from "./expansion-masks.js";
import { maskExpansions } from "./make-expansions.js";
import { wordNamesOldPackage } from "./old-package-words.js";
import { endsWord, readWord, type ShellWord } from "./shell-word-parts.js";
import { placedCommands } from "./shell-words.js";
import { unquotedRawText } from "./word-places.js";
import { decisionValue } from "./word-substitutions.js";

/**
 * The words of an ignored file that name an old package, read by the shell's word reader as the
 * words of a listed file are (shell-word-parts.ts): make's expansions and the shell's references
 * after `$$` are one masked word each (expansion-masks.ts), a quoted part or a substitution
 * belongs to its word (`"$(X)"/openapi-typescript`), and the word as the rules read it
 * (`decisionValue`) decides by the rule of the listed files (`wordNamesOldPackage`). Make's
 * text is not a command, so make's operators part its words too (`GEN:=openapi-typescript`).
 * Two places hold their own
 * words, as in a listed file: the text of a call (`$(or $(T),openapi-fetch)`, whose step names
 * the call) and a quoted command line (`'npx openapi-typescript'`, whose step names its word).
 */

/** Make's own operators, which part the words of its text as blanks do. */
const MAKE_BREAK_RE = /[=:,{}]/;
/** What parts the words of the text of a call. */
const CALL_WORD_RE = /[^\s=:;,()'"`{}|&<>]+/g;
const QUOTE_RE = /['"]/;
/** A reference of the shell after make's `$$` (`$${X}`, `$$(pwd)`), with no nesting. */
const SHELL_REFERENCE_RE = /\$\$[({][^\s(){}]*[)}]/g;
const DOLLAR = "$";

/** A word of a text: where it starts and ends. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** The read text: as written, and with its expansions masked at the same offsets. */
interface ReadText {
  readonly written: string;
  readonly masked: string;
}

/** The text with each make expansion and each shell reference after `$$` masked. */
function maskedText(text: string): string {
  return maskExpansions(text).replace(
    SHELL_REFERENCE_RE,
    (reference) => `${DOLLAR}${maskedExpansion(reference.length - 1)}`,
  );
}

const endsMakeWord = (text: string, index: number): boolean =>
  endsWord(text, index) || MAKE_BREAK_RE.test(text[index] as string);

/** The words of the masked text, in order. */
function wordsOf(masked: string): ShellWord[] {
  const words: ShellWord[] = [];
  for (let at = 0; at < masked.length; ) {
    const word = endsMakeWord(masked, at) ? undefined : readWord(masked, at, endsMakeWord);
    if (word === undefined || word.end === at) {
      at++;
      continue;
    }
    words.push(word);
    at = word.end;
  }
  return words;
}

/** Where the masked characters from `from` end. */
function runEnd(masked: string, from: number, end: number): number {
  let at = from;
  while (at < end && masked[at] === EXPANSION_MASK) {
    at++;
  }
  return at;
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

/** The words of the command line that a quoted word holds, placed in the text. */
const quotedCommandWords = (word: ShellWord): ShellWord[] =>
  QUOTE_RE.test(word.raw) ? placedCommands(unquotedRawText(word, 0)).flat() : [];

/** The first word of a text that names an old package, as the text writes it, or undefined. */
export function oldPackageMentionIn(written: string): Span | undefined {
  const text = { written, masked: maskedText(written) };
  for (const word of wordsOf(text.masked)) {
    if (wordNamesOldPackage(decisionValue(word.raw)) || callNamesOldPackage(text, word)) {
      return { start: word.start, end: word.end };
    }
    const inner = quotedCommandWords(word).find(({ raw }) =>
      wordNamesOldPackage(decisionValue(raw)),
    );
    if (inner !== undefined) {
      return { start: inner.start, end: inner.end };
    }
  }
  return undefined;
}
