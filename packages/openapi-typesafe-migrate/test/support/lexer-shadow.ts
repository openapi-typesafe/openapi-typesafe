import { lexShell, wordsOf } from "../../src/domain/shell-lexer/shell-lexer.js";
import type { LexedWord, ShellToken, WordPart } from "../../src/domain/shell-lexer/word-parts.js";
import { topLevelWords } from "../../src/domain/shell-words.js";
import type { Span } from "../../src/domain/source/span.js";
import { lexerBoundaryRule } from "./intended-differences.js";

/**
 * The shadow comparison of ADR-048 step 1: the word boundaries of the new lexer against those of
 * the old reader (`topLevelWords`) on one text. Each word that only one of them has is a
 * difference; a listed rule of intended-differences.ts must explain it, by the new word that
 * covers it and the token before that word.
 */

/** A word that only one reader has, and the rule that explains it or UNEXPLAINED. */
export interface BoundaryDifference {
  readonly word: string;
  readonly reader: "old" | "new";
  readonly rule: string;
}

/** What a rule reads: the new word at a difference, its text, and the token before it. */
export interface BoundaryContext {
  readonly text: string;
  readonly word: LexedWord | undefined;
  readonly previous: ShellToken | undefined;
  /** The new words up to the difference: an old reader's quote opened there runs on past it. */
  readonly earlier: readonly LexedWord[];
}

const keyOf = ({ start, end }: Span): string => `${start}:${end}`;
const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

/** The parts of a word and of the double quotes in it, in order. */
export const allParts = (parts: readonly WordPart[]): WordPart[] =>
  parts.flatMap((part) =>
    part.kind === "double-quoted" ? [part, ...allParts(part.parts)] : [part],
  );

function contextAt(text: string, tokens: readonly ShellToken[], span: Span): BoundaryContext {
  const at = tokens.findIndex((token) => token.kind === "word" && overlaps(token.span, span));
  const word = tokens[at];
  return {
    text,
    word: word?.kind === "word" ? word : undefined,
    previous: at > 0 ? tokens[at - 1] : undefined,
    earlier: wordsOf(tokens).filter((token) => token.span.start < span.end),
  };
}

/** The word boundaries of `text` that the new lexer and the old reader do not share. */
export function boundaryDifferences(text: string): BoundaryDifference[] {
  const { tokens } = lexShell({ text });
  const fresh = wordsOf(tokens).map((word) => word.span);
  const old = topLevelWords(text).map(({ start, end }) => ({ start, end }));
  const freshKeys = new Set(fresh.map(keyOf));
  const oldKeys = new Set(old.map(keyOf));
  const differences = [
    ...old.filter((span) => !freshKeys.has(keyOf(span))).map((span) => ["old", span] as const),
    ...fresh.filter((span) => !oldKeys.has(keyOf(span))).map((span) => ["new", span] as const),
  ];
  return differences.map(([reader, span]) => ({
    word: text.slice(span.start, span.end),
    reader,
    rule: lexerBoundaryRule(contextAt(text, tokens, span)),
  }));
}
