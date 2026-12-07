import type { Finding } from "../argument-findings.js";
import type { ManualStep } from "../migration-findings.js";
import type { Span } from "../source/span.js";

/**
 * A step names its word as the Source writes it (ADR-048): `Source.slice(span)` from the word's
 * first character to its last. A word of a nested script may start or end at a character that
 * an escape or a quote of an outer layer writes, so the span is widened to whole escape pairs
 * (`\$`, `\"`) and to the whole `'\''` that writes a single quote inside single quotes: the
 * named text never starts or ends inside one. A quote that never closes runs to the end of
 * the text, so its word stops before the line breaks it ends with, a `\` line continuation
 * too: a step names no line break.
 */

const BACKSLASH = "\\";
const QUOTE = "'";
const QUOTE_ESCAPE = "\\'";
const LINE_FEED = "\n";
const CARRIAGE_RETURN = "\r";

/** Whether the character at `at` is escaped: an odd run of backslashes is right before it. */
function isEscaped(text: string, at: number): boolean {
  let count = 0;
  for (let before = at - 1; before >= 0 && text[before] === BACKSLASH; before--) {
    count++;
  }
  return count % 2 === 1;
}

/** The start of a word, moved back over the escape or the `'\''` it starts inside. */
function wholeStart(text: string, start: number): number {
  const escaped = start > 0 && isEscaped(text, start) ? start - 1 : start;
  const isInQuoteEscape = text.startsWith(QUOTE_ESCAPE, escaped) && text[escaped - 1] === QUOTE;
  return isInQuoteEscape ? escaped - 1 : escaped;
}

/** The end of a word, moved on over the escape or the `'\''` it ends inside. */
function wholeEnd(text: string, end: number): number {
  if (text[end - 1] === BACKSLASH && !isEscaped(text, end - 1)) {
    return end + 1;
  }
  const isQuoteEscape = text[end - 1] === QUOTE && isEscaped(text, end - 1);
  return isQuoteEscape && text[end] === QUOTE ? end + 1 : end;
}

/** The width of the line break that ends at `end`: `\n`, `\r\n` or a `\` continuation. */
function lineBreakWidth(text: string, start: number, end: number): number {
  if (text[end - 1] !== LINE_FEED) {
    return 0;
  }
  const isPrefixed = end - 2 >= start;
  if (isPrefixed && isEscaped(text, end - 1)) {
    return 2;
  }
  return isPrefixed && text[end - 2] === CARRIAGE_RETURN ? 2 : 1;
}

/** The end of a word before the line breaks that it ends with. */
function endBeforeLineBreaks(text: string, start: number, end: number): number {
  let before = end;
  for (let width = lineBreakWidth(text, start, before); width > 0; ) {
    before -= width;
    width = lineBreakWidth(text, start, before);
  }
  return before;
}

/** A word's span in the Source widened to whole escapes and quote escapes. */
export function wholeWordSpan(text: string, span: Span): Span {
  const start = wholeStart(text, span.start);
  return { start, end: endBeforeLineBreaks(text, start, wholeEnd(text, span.end)) };
}

/** A step with the word it names as `text`. Only these kinds name a word of a command. */
function namingStep(step: ManualStep, text: string): ManualStep {
  switch (step.kind) {
    case "old-name-in-command":
      return { ...step, word: text };
    case "variable-not-only-generator":
      return { ...step, variable: text };
    case "old-package-file":
      return { ...step, path: text };
    default:
      return step;
  }
}

/**
 * A finding whose step names its word as `written`, the text it was read from, writes it. A word
 * whose characters quotes part (`sh -c 'a'"'"'b'`) is named by the text at the offset of each, as
 * the shell that reads it again gets it.
 */
function writtenFinding(finding: Finding, written: string): Finding {
  const { manualStep, wordSpan } = finding;
  if (manualStep === undefined || wordSpan === undefined) {
    return finding;
  }
  const text =
    wordSpan.pieces?.map((piece) => written.slice(piece.start, piece.end)).join("") ??
    wordSpan.written?.map((offset) => written[offset]).join("") ??
    written.slice(wordSpan.start, wordSpan.end);
  return { ...finding, manualStep: namingStep(manualStep, text) };
}

/** A finding whose step names its word by the Source, at whole escapes. */
export function sourceNamedFinding(finding: Finding, text: string): Finding {
  const { wordSpan } = finding;
  // A word named by the offset of each character (one across pieces) is named as it is.
  const whole =
    wordSpan === undefined || wordSpan.written !== undefined || wordSpan.pieces !== undefined
      ? finding
      : { ...finding, wordSpan: wholeWordSpan(text, wordSpan) };
  return writtenFinding(whole, text);
}
