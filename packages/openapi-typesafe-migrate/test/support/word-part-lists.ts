import type { WordPart } from "../../src/domain/shell-lexer/word-parts.js";

/** The parts of a word and of the double quotes in it, in order. */
export const allParts = (parts: readonly WordPart[]): WordPart[] =>
  parts.flatMap((part) =>
    part.kind === "double-quoted" ? [part, ...allParts(part.parts)] : [part],
  );
