import type { JustLiteral } from "./just-expressions.js";
import {
  type EmbeddedScript,
  EmbeddedScriptBuilder,
  type SourceHole,
  sourceSpanScript,
} from "./source/embedded-script.js";
import type { Span } from "./source/span.js";

/**
 * The front-end of justfiles for ADR-048: the shell texts of a justfile as embedded scripts.
 * just runs each recipe line in a shell of its own, after it takes off the line's indent and its
 * `@` and `-` prefixes and fills each `{{ }}` (a hole); a recipe with a shell shebang is one
 * script that the shell reads whole, without the recipe's indent. Assignments and recipe headers
 * are read by just, and a recipe for another program is not shell text: none of them is a script.
 */

/** Where the shell texts of a justfile are. */
export interface JustTexts {
  /** The spans that just reads and no shell does: assignments, headers, other programs' recipes. */
  readonly skipped: readonly Span[];
  /** The bodies of the recipes with a shell shebang. */
  readonly shellBodies: readonly Span[];
  /** The interpolations, in order: holes of the recipe lines. */
  readonly holes: readonly SourceHole[];
}

const LINE_FEED = "\n";
const BLANKS = new Set([" ", "\t"]);
const RECIPE_PREFIXES = new Set(["@", "-"]);
const CARRIAGE_RETURN = "\r";
const BACKSLASH = "\\";

/** The end of the line that starts at `start`, before its line feed, or the end of `end`. */
function lineEndFrom(text: string, start: number, end: number): number {
  const at = text.indexOf(LINE_FEED, start);
  return at === -1 || at > end ? end : at;
}

/** The offset after the characters of `set` from `start` on, up to `end`. */
function afterAll(text: string, start: number, end: number, set: ReadonlySet<string>): number {
  let at = start;
  while (at < end && set.has(text[at] as string)) {
    at++;
  }
  return at;
}

/** The start of a recipe line's command: after its indent and its `@` and `-` prefixes. */
const commandStart = (text: string, start: number, end: number): number =>
  afterAll(text, afterAll(text, start, end, BLANKS), end, RECIPE_PREFIXES);

/**
 * Whether just continues a recipe line on the next one: its text ends with a `\`, before the
 * CR of a CR LF. Just checks one `\`, not an odd run as a shell does: `a\\` continues too
 * (casey/just src/line.rs `is_continuation`).
 */
function isJustContinued(text: string, start: number, end: number): boolean {
  const last = text[end - 1] === CARRIAGE_RETURN ? end - 2 : end - 1;
  return last >= start && text[last] === BACKSLASH;
}

/**
 * The script of recipe lines between `start` and `end`, in line mode: each logical line from its
 * command on, as just gives it to the shell. Just joins a line that a `\` continues to the next
 * one itself: it drops the `\` and the line break and takes the blanks off the start of the
 * next line (casey/just src/recipe.rs `run_shell`, src/evaluator.rs `evaluate_line`). A word
 * cut by such a join is not in one piece of the file, so it is never edited.
 */
function recipeLines(text: string, span: Span, holes: readonly SourceHole[]): EmbeddedScript {
  const builder = new EmbeddedScriptBuilder(text, span.start, holes);
  let isLogicalStart = true;
  for (let start = span.start; start <= span.end; ) {
    const end = lineEndFrom(text, start, span.end);
    const from = isLogicalStart
      ? commandStart(text, start, end)
      : afterAll(text, start, end, BLANKS);
    const isContinued = end < span.end && isJustContinued(text, start, end);
    const backslash = text[end - 1] === CARRIAGE_RETURN ? end - 2 : end - 1;
    builder.copy(from, Math.max(from, isContinued ? backslash : end));
    if (end < span.end && !isContinued) {
      builder.copy(end, end + 1);
    }
    isLogicalStart = !isContinued;
    start = end + 1;
  }
  return builder.build("line");
}

/** The indent of the first line of a body that has text: just takes it off each line. */
function bodyIndent(text: string, span: Span): number {
  for (let start = span.start; start < span.end; ) {
    const end = lineEndFrom(text, start, span.end);
    const indent = afterAll(text, start, end, BLANKS);
    if (indent < end && text[indent] !== CARRIAGE_RETURN) {
      return indent - start;
    }
    start = end + 1;
  }
  return 0;
}

/** The script of a recipe with a shell shebang: its body without the indent, read whole. */
function shebangBody(text: string, span: Span, holes: readonly SourceHole[]): EmbeddedScript {
  const indent = bodyIndent(text, span);
  const builder = new EmbeddedScriptBuilder(text, span.start, holes);
  for (let start = span.start; start < span.end; ) {
    const end = lineEndFrom(text, start, span.end);
    const from = Math.min(afterAll(text, start, end, BLANKS), start + indent);
    builder.copy(from, Math.min(end + 1, span.end));
    start = end + 1;
  }
  return builder.build("whole");
}

/** The spans of `[0, length)` outside `taken` (sorted, apart). */
function freeSpans(taken: readonly Span[], length: number): Span[] {
  const free: Span[] = [];
  let start = 0;
  for (const span of taken) {
    if (span.start > start) {
      free.push({ start, end: span.start });
    }
    start = Math.max(start, span.end);
  }
  return start < length ? [...free, { start, end: length }] : free;
}

/** The scripts of the recipe lines and of the recipes with a shell shebang of a justfile. */
export function justScripts(text: string, texts: JustTexts): EmbeddedScript[] {
  const bodies = texts.shellBodies.map((span) => ({ span, isBody: true }));
  const taken = [...texts.skipped.map((span) => ({ span, isBody: false })), ...bodies].sort(
    (left, right) => left.span.start - right.span.start,
  );
  const lines = freeSpans(
    taken.map(({ span }) => span),
    text.length,
  ).map((span) => recipeLines(text, span, texts.holes));
  return [...lines, ...bodies.map(({ span }) => shebangBody(text, span, texts.holes))];
}

/** The script of a literal's text as written: just gives a string or backtick to a shell. */
export const literalScript = (text: string, literal: JustLiteral): EmbeddedScript =>
  sourceSpanScript(
    text,
    { start: literal.contentStart, end: literal.contentStart + literal.content.length },
    "whole",
  );
