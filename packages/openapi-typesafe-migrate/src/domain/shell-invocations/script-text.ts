import { ansiCPieces } from "../shell-lexer/ansi-c.js";
import type { HolePart, LexedWord, WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import {
  composeMaps,
  type DerivedText,
  DerivedTextBuilder,
  identityMap,
  type SourceMap,
  sourceEnd,
  sourceOffset,
  sourceRange,
  sourceSpan,
} from "../source/source-map.js";
import { type Span, spanLength } from "../source/span.js";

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
  /**
   * The expansions that the shell outside evaluates before this one reads the text, in order:
   * holes, whose value the tool does not know. Quotes in the text keep a `$` literal only in
   * the layer that takes them off, so a hole inside single quotes is still a hole.
   */
  readonly holes: readonly Span[];
  /** Where the Source has the holes that a tool fills (make, just, a CI), and no shell. */
  readonly toolHoles: ReadonlySet<number>;
  /**
   * Whether cmd.exe may read the text (a command string of package.json, which npm runs in cmd
   * on Windows): there `\` separates folders. A POSIX shell reads it as an escape, and so does
   * every script derived from this one (`sh -c`, a backquote), which is never set.
   */
  readonly isWindowsShell?: boolean;
  /**
   * The arguments that a runner fills the placeholders of the text with (`concurrently -P "npx
   * … {1}" -- -it`, round 23), for the text and every script derived from it; none where no
   * runner fills them, and `{1}` is text.
   */
  readonly placeholderArgs?: readonly string[];
}

/** A span of a script: where it is in its script, which the policy lexes, and in the Source. */
export interface ScriptSpan {
  readonly script: ScriptText;
  readonly local: Span;
  readonly span: Span;
}

/**
 * The text a reader starts from, with the holes that another tool fills in it before the shell
 * reads it (a just `{{ }}`, a CI `${{ }}`): a script file has none.
 */
export const sourceScript = (
  text: string,
  holes: readonly Span[] = [],
  isWindowsShell = false,
): ScriptText => ({
  text,
  map: identityMap({ start: 0, end: text.length }),
  isNamedInPlace: true,
  holes,
  toolHoles: new Set(holes.map(({ start }) => start)),
  ...(isWindowsShell ? { isWindowsShell } : {}),
});

/** A text that a shell reads after the shell outside has expanded and unquoted it. */
export interface ExpandedText {
  readonly derived: DerivedText;
  /** Where the expansions of the shell outside are in the derived text. */
  readonly holes: readonly Span[];
}

/** A text derived from `outer`, whose map reads `outer.text`. */
export const derivedScript = (
  outer: ScriptText,
  expanded: ExpandedText,
  isNamedInPlace: boolean,
  placeholderArgs = outer.placeholderArgs,
): ScriptText => ({
  text: expanded.derived.text,
  map: composeMaps(outer.map, expanded.derived.map),
  isNamedInPlace: isNamedInPlace && outer.isNamedInPlace,
  holes: expanded.holes,
  toolHoles: outer.toolHoles,
  ...(placeholderArgs === undefined ? {} : { placeholderArgs }),
});

/** The holes of a script inside `span`, for a lexer that reads only that span. */
export const holesWithin = (script: ScriptText, span: Span): Span[] =>
  script.holes.filter((hole) => hole.start >= span.start && hole.end <= span.end);

/** Where a span of a script is in the Source: from its first character to after its last. */
export const placeOf = (script: ScriptText, span: Span): Span => sourceRange(script.map, span);

const BACKSLASH_WIDTH = 1;
const LINE_BREAK = "\n";

/** Copies what the shell keeps of an escape: the escaped character, nothing of a `\` LF. */
function copyEscape(builder: DerivedTextBuilder, text: string, span: Span): void {
  // A backslash that ends the text escapes nothing, so bash keeps it (`echo a\` prints `a\`).
  // One cut before a hole escapes the first character of the hole's value: it is dropped.
  if (span.end - span.start === BACKSLASH_WIDTH && span.end >= text.length) {
    builder.copy(span.start, span.end);
  } else if (text[span.start + BACKSLASH_WIDTH] !== LINE_BREAK) {
    builder.copy(span.start + BACKSLASH_WIDTH, span.end);
  }
}

/** A derived text being built, and the holes copied into it so far. */
interface ExpandingText {
  readonly builder: DerivedTextBuilder;
  readonly holes: Span[];
}

/**
 * Copies an expansion as written, as a hole: the shell outside replaces it with a value the tool
 * does not know before the shell that reads the derived text sees it.
 */
function copyHole(expanding: ExpandingText, span: Span): void {
  const start = expanding.builder.length;
  expanding.builder.copy(span.start, span.end);
  expanding.holes.push({ start, end: expanding.builder.length });
}

/**
 * Copies a span of the body of `$'…'` as bash decodes it: each character an escape writes is
 * placed at the escape, so a rename that would touch it is a step (source-map.ts `write`).
 */
function copyDecoded(builder: DerivedTextBuilder, source: string, span: Span): void {
  for (const piece of ansiCPieces(source, span.start, span.end)) {
    if (piece.kind === "copy") {
      builder.copy(piece.start, piece.end);
    } else {
      for (const char of piece.text) {
        builder.write(char, piece.at, piece.width);
      }
    }
  }
}

/**
 * Copies a span as written with the holes that make or just fill in it: the body of single
 * quotes, or an array list. The body of `$'…'` is decoded (`isAnsiC`).
 */
function copyWithHoles(
  expanding: ExpandingText,
  span: Span,
  holes: readonly HolePart[],
  ansiC?: string,
): void {
  const copy = (start: number, end: number): void =>
    ansiC === undefined
      ? expanding.builder.copy(start, end)
      : copyDecoded(expanding.builder, ansiC, { start, end });
  let copied = span.start;
  for (const hole of holes) {
    copy(copied, hole.span.start);
    copyHole(expanding, hole.span);
    copied = hole.span.end;
  }
  copy(copied, span.end);
}

/** Copies parts as the shell reads them after expansion and quote removal. */
function copyUnquoted(expanding: ExpandingText, text: string, parts: readonly WordPart[]): void {
  for (const part of parts) {
    if (part.kind === "literal") {
      expanding.builder.copy(part.span.start, part.span.end);
    } else if (part.kind === "escape") {
      copyEscape(expanding.builder, text, part.span);
    } else if (part.kind === "single-quoted") {
      copyWithHoles(expanding, part.body, part.holes, part.isAnsiC ? text : undefined);
    } else if (part.kind === "double-quoted") {
      copyUnquoted(expanding, text, part.parts);
    } else if (part.kind === "array-list") {
      // The words of an array list are read as a command line, with their own expansions.
      copyWithHoles(expanding, part.span, part.holes);
    } else {
      copyHole(expanding, part.span);
    }
  }
}

/**
 * Parts from `from` (an offset of the text) on, as the shell reads them: the value of a word
 * after quote removal, or the body of an unquoted here-document, with the expansions as holes.
 */
export function expandedParts(
  text: string,
  parts: readonly WordPart[],
  from: number,
): ExpandedText {
  const expanding: ExpandingText = { builder: new DerivedTextBuilder(text, from), holes: [] };
  copyFrom(expanding, text, parts, from);
  return { derived: expanding.builder.build(), holes: expanding.holes };
}

/**
 * Copies the parts from `from` on. A part that `from` falls inside is cut there: a literal, or
 * a quoted part whose text starts before it (`echo "C=npx …"`, round 23).
 */
function copyFrom(
  expanding: ExpandingText,
  text: string,
  parts: readonly WordPart[],
  from: number,
): void {
  const after = parts.filter((part) => part.span.end > from);
  const [first, ...rest] = after;
  if (first === undefined || first.span.start >= from) {
    copyUnquoted(expanding, text, after);
    return;
  }
  if (first.kind === "literal") {
    expanding.builder.copy(from, first.span.end);
  } else if (first.kind === "double-quoted") {
    copyFrom(expanding, text, first.parts, from);
  } else if (first.kind === "single-quoted" && !first.isAnsiC) {
    const holes = first.holes.filter((hole) => hole.span.start >= from);
    copyWithHoles(
      expanding,
      { start: Math.max(from, first.body.start), end: first.body.end },
      holes,
    );
  } else {
    copyUnquoted(expanding, text, [first]);
  }
  copyUnquoted(expanding, text, rest);
}

/**
 * The text that `eval` reads: its words after expansion and quote removal, joined by single
 * spaces, as bash joins them before it parses the result as a new script. Each expansion of
 * the shell outside is a hole of that text.
 */
export function joinedWords(text: string, words: readonly LexedWord[]): ExpandedText {
  const from = words[0]?.span.start ?? 0;
  const expanding: ExpandingText = { builder: new DerivedTextBuilder(text, from), holes: [] };
  words.forEach((word, index) => {
    if (index > 0) {
      expanding.builder.space((words[index - 1] as LexedWord).span.end);
    }
    copyUnquoted(expanding, text, word.parts);
  });
  return { derived: expanding.builder.build(), holes: expanding.holes };
}

/**
 * A piece of a text that a command writes: the value of a word, the Source at a span as it is,
 * or one character that the command writes itself for the Source at `span` (printf's `\n`).
 */
export type WrittenPiece =
  | { readonly kind: "word"; readonly word: LexedWord; readonly isEscaped?: boolean }
  | { readonly kind: "copy"; readonly span: Span }
  | { readonly kind: "char"; readonly char: string; readonly span: Span };

/** A written text, and where the words whose escapes the command decodes (`%b`) are in it. */
export interface WrittenText extends ExpandedText {
  readonly escaped: readonly Span[];
}

/** The text that some pieces make, each word's expansions holes of it (`printf`'s output). */
export function writtenText(
  text: string,
  from: number,
  pieces: readonly WrittenPiece[],
): WrittenText {
  const expanding: ExpandingText = { builder: new DerivedTextBuilder(text, from), holes: [] };
  const escaped: Span[] = [];
  for (const piece of pieces) {
    if (piece.kind === "word") {
      const start = expanding.builder.length;
      copyUnquoted(expanding, text, piece.word.parts);
      if (piece.isEscaped === true) {
        escaped.push({ start, end: expanding.builder.length });
      }
    } else if (piece.kind === "copy") {
      expanding.builder.copy(piece.span.start, piece.span.end);
    } else {
      expanding.builder.write(piece.char, piece.span.start, spanLength(piece.span));
    }
  }
  return { derived: expanding.builder.build(), holes: expanding.holes, escaped };
}

/** The value of a word from `from` on, after quote removal. */
export const unquotedParts = (
  text: string,
  parts: readonly WordPart[],
  from: number,
): DerivedText => expandedParts(text, parts, from).derived;

/**
 * A lexed word as the readers of command roles and variables see it (shell-word-parts.ts): its
 * value after quote removal, its text as written, and where each character of it is in the
 * Source when the text is derived and the word is not in one piece there.
 */
export function bridgedWord(script: ScriptText, word: LexedWord): ShellWord {
  const { span } = word;
  const raw = script.text.slice(span.start, span.end);
  const value = unquotedParts(script.text, word.parts, span.start).text;
  // A word with a decoded character (`$'\x2dit'`) is longer in the Source: not written there.
  const copied = sourceSpan(script.map, span);
  const isCopied = copied !== undefined && spanLength(copied) === spanLength(span);
  const placed = script.isNamedInPlace ? placeOf(script, span) : isCopied ? copied : undefined;
  if (placed !== undefined) {
    return { start: placed.start, end: placed.end, value, raw };
  }
  const written = Array.from(raw, (_, index) => sourceOffset(script.map, span.start + index));
  const writtenEnds = Array.from(raw, (_, index) => sourceEnd(script.map, span.start + index + 1));
  const { start, end } = sourceRange(script.map, span);
  return { start, end, value, raw, written, writtenEnds };
}
