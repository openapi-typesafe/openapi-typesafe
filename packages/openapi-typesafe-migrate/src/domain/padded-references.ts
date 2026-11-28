import { EXPANSION_MASK } from "./expansion-masks.js";
import { endsWord } from "./shell-word-parts.js";

/**
 * A reference that a file's tool replaces before the shell runs (`${{ env.BIN }}`, Compose's
 * `$$BIN`) is read as the shell variable it names, padded to the reference's length so that
 * every offset stays where it is in the file and a step names the word as the file writes it.
 * Blanks pad a reference that ends its word. A blank after one with text glued to it would part
 * the two (`${{ env.BIN }}/openapi-typescript` read as `$BIN` and `/openapi-typescript`), so
 * there the pad is the mask of expansion-masks.ts: the shell reader keeps it in the word, and the
 * word decision reads it as part of the expansion before it.
 */

const BLANK = " ";

/**
 * Whether text after `end` is glued to the word that ends there. A closing quote is too: the
 * blanks would be part of the quoted value (`"$BIN    "openapi-typescript`) and part the
 * expansion from the name after the quote.
 */
const isGluedAt = (text: string, end: number): boolean => end < text.length && !endsWord(text, end);

/** `read` in place of `text` from `start` to `end`, padded to that length (see above). */
export function paddedReference(text: string, start: number, end: number, read: string): string {
  return read.padEnd(end - start, isGluedAt(text, end) ? EXPANSION_MASK : BLANK);
}

/**
 * The text with each match of `pattern` (a global expression) read as what `replace` gives for
 * it, padded to the match's length, or kept as written where it gives undefined.
 */
export function withPaddedReferences(
  text: string,
  pattern: RegExp,
  replace: (match: RegExpMatchArray) => string | undefined,
): string {
  const parts: string[] = [];
  let copiedUpTo = 0;
  for (const match of text.matchAll(pattern)) {
    const read = replace(match);
    if (read !== undefined) {
      const end = match.index + match[0].length;
      parts.push(
        text.slice(copiedUpTo, match.index),
        paddedReference(text, match.index, end, read),
      );
      copiedUpTo = end;
    }
  }
  parts.push(text.slice(copiedUpTo));
  return parts.join("");
}
