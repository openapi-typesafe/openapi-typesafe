import type { LexedWord, WordPart } from "../shell-lexer/word-parts.js";

/**
 * The words of a command line held in a variable that no eval or `sh -c` runs
 * (`GEN="npx openapi-typescript\$V"`, then `$GEN` or `echo "$GEN"`): no second shell parses
 * them, so their `$` and backquotes are plain text. The holes of the first shell stay
 * expansions, and quotes stay as the tool reads them for a variable's program (ADR-048).
 */

/** A part as plain text when it is a second shell's expansion. */
function literalPart(part: WordPart): WordPart {
  switch (part.kind) {
    case "param":
    case "subst":
    case "arith":
    case "backquote":
      return { kind: "literal", span: part.span };
    case "double-quoted":
      return { ...part, parts: part.parts.map(literalPart) };
    default:
      return part;
  }
}

/** The words with the second shell's expansions read as plain text. */
export const literalWords = (words: readonly LexedWord[]): LexedWord[] =>
  words.map((word) => ({ ...word, parts: word.parts.map(literalPart) }));

/** The key of an item of an associative array: `[gen]=` in `declare -A m=([gen]='…')`. */
const KEYED_ITEM_RE = /^\[[^\]]*\]\+?=/;

/**
 * The values of the items of an array list, without their keys: an eval of `${m[gen]}` runs
 * the text after `[gen]=`, so the data of the array is its values.
 */
export function itemValues(text: string, words: readonly LexedWord[]): LexedWord[] {
  return words.map((word) => {
    const [first, ...rest] = word.parts;
    const key =
      first?.kind === "literal"
        ? KEYED_ITEM_RE.exec(text.slice(first.span.start, first.span.end))
        : null;
    if (first === undefined || key === null) {
      return word;
    }
    const start = first.span.start + key[0].length;
    // The literal part is kept even when the key was all of it: an empty literal adds no text.
    const value = { ...first, span: { start, end: first.span.end } };
    return { ...word, span: { start, end: word.span.end }, parts: [value, ...rest] };
  });
}
