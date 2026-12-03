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
