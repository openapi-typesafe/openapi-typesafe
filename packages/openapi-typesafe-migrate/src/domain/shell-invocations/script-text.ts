import type { LexedWord, WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  composeMaps,
  type DerivedText,
  DerivedTextBuilder,
  identityMap,
  type SourceMap,
  sourceOffset,
  sourceSpan,
} from "../source/source-map.js";
import type { Span } from "../source/span.js";

/**
 * A shell text the InvocationFinder reads (ADR-048): the Source itself, or a text derived from
 * it (a `-c` script after quote removal, the script of a backquote), with its map to the Source.
 */
export interface ScriptText {
  readonly text: string;
  readonly map: SourceMap;
  /**
   * Whether a word is named by the Source from its first character to its last: true where the
   * derivation only takes escapes off (a backquote's script, an unquoted here-document body),
   * so the Source writes the word in one piece; a `-c` script after quote removal is named by
   * the characters the shell joins.
   */
  readonly isNamedInPlace: boolean;
}

export const sourceScript = (text: string): ScriptText => ({
  text,
  map: identityMap({ start: 0, end: text.length }),
  isNamedInPlace: true,
});

/** A text derived from `outer`, whose map reads `outer.text`. */
export const derivedScript = (
  outer: ScriptText,
  derived: DerivedText,
  isNamedInPlace: boolean,
): ScriptText => ({
  text: derived.text,
  map: composeMaps(outer.map, derived.map),
  isNamedInPlace: isNamedInPlace && outer.isNamedInPlace,
});

/** Where a span of a script is in the Source: from its first character to after its last. */
export function placeOf(script: ScriptText, span: Span): Span {
  const placed = sourceSpan(script.map, span);
  if (placed !== undefined) {
    return placed;
  }
  const start = sourceOffset(script.map, span.start);
  return { start, end: Math.max(start, sourceOffset(script.map, span.end - 1) + 1) };
}

const BACKSLASH_WIDTH = 1;
const LINE_BREAK = "\n";

/** Copies what the shell keeps of an escape: the escaped character, nothing of a `\` LF. */
function copyEscape(builder: DerivedTextBuilder, text: string, span: Span): void {
  if (text[span.start + BACKSLASH_WIDTH] !== LINE_BREAK) {
    builder.copy(span.start + BACKSLASH_WIDTH, span.end);
  }
}

/** Copies the parts of a word as the shell reads them after quote removal. */
function copyUnquoted(builder: DerivedTextBuilder, text: string, parts: readonly WordPart[]) {
  for (const part of parts) {
    if (part.kind === "escape") {
      copyEscape(builder, text, part.span);
    } else if (part.kind === "single-quoted") {
      builder.copy(part.body.start, part.body.end);
    } else if (part.kind === "double-quoted") {
      copyUnquoted(builder, text, part.parts);
    } else {
      // An expansion stays as written: the shell that reads the derived text expands it.
      builder.copy(part.span.start, part.span.end);
    }
  }
}

/** The parts of a word from `from` (an offset of the text) on, as the shell reads them. */
export function unquotedParts(text: string, parts: readonly WordPart[], from: number): DerivedText {
  const builder = new DerivedTextBuilder(text, from);
  const after = parts.filter((part) => part.span.end > from);
  const [first, ...rest] = after;
  if (first?.kind === "literal" && first.span.start < from) {
    builder.copy(from, first.span.end);
    copyUnquoted(builder, text, rest);
  } else {
    copyUnquoted(builder, text, after);
  }
  return builder.build();
}

/**
 * A lexed word as the readers of command roles and variables see it (shell-word-parts.ts): its
 * value after quote removal, its text as written, and where each character of it is in the
 * Source when the text is derived and the word is not in one piece there.
 */
export function bridgedWord(script: ScriptText, word: LexedWord): ShellWord {
  const { span } = word;
  const raw = script.text.slice(span.start, span.end);
  const value = unquotedParts(script.text, word.parts, span.start).text;
  const placed = script.isNamedInPlace ? placeOf(script, span) : sourceSpan(script.map, span);
  if (placed !== undefined) {
    return { start: placed.start, end: placed.end, value, raw };
  }
  const written = Array.from(raw, (_, index) => sourceOffset(script.map, span.start + index));
  const start = sourceOffset(script.map, span.start);
  return { start, end: (written.at(-1) ?? start) + 1, value, raw, written };
}
