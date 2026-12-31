import type { Finding } from "../argument-findings.js";
import { HOST_VALUE } from "../host-words.js";
import type { ManualStep } from "../migration-findings.js";
import type { Span } from "../source/span.js";
import { hideUrlCredentials } from "../url-credentials.js";
import type { WordSpan } from "../word-places.js";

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

/** A step with the word it names as `text`. Every kind that names a word of a command is here. */
function namingStep(step: ManualStep, text: string): ManualStep {
  switch (step.kind) {
    case "old-name-in-command":
      return { ...step, word: text };
    case "variable-not-only-generator":
      return { ...step, variable: text };
    case "old-package-file":
      return { ...step, path: text };
    case "extra-schema":
      return { ...step, word: hideUrlCredentials(text) };
    case "flags-in-variable":
      return { ...step, variable: text };
    case "guarded-run-kept":
      return { ...step, testWord: text };
    case "pinned-package":
      return { ...step, program: text };
    case "old-flag-left":
      // A flag is named by the text the program gets, unless a language fills a part of it.
      return step.flag.includes(HOST_VALUE) ? { ...step, flag: text } : step;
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
  const { manualStep, wordSpan, blockerSpan } = finding;
  if (manualStep === undefined) {
    return finding;
  }
  const named =
    wordSpan === undefined
      ? manualStep
      : namingStep(manualStep, textAt(closedSpan(written, wordSpan), written));
  // Only a kept name's step names the word that blocked it.
  const isBlocked = named.kind === "old-name-in-command" && named.blockedBy !== undefined;
  if (named.kind !== "old-name-in-command" || !isBlocked || blockerSpan === undefined) {
    return { ...finding, manualStep: named };
  }
  const blockedBy = textAt(closedSpan(written, blockerSpan), written);
  return { ...finding, manualStep: { ...named, blockedBy } };
}

const QUOTE_CHARACTERS = ["'", '"'];

/**
 * A word's span moved on over the quotes that close the ones it opens: a flag that an outer
 * layer's quotes split (`sh -c "… -"'it'`) is named with its closing quote (`-"'it'`), and so is
 * a quoted word of another language (`"$PSScriptRoot/x"`).
 */
function closedSpan(text: string, span: WordSpan): WordSpan {
  if (span.written !== undefined || span.pieces !== undefined) {
    return span;
  }
  let { end } = span;
  const isOpen = (quote: string): boolean =>
    text.slice(span.start, end).split(quote).length % 2 === 0 && text[end] === quote;
  while (QUOTE_CHARACTERS.some(isOpen)) {
    end += 1;
  }
  return { ...span, end };
}

/** The text that a word span names, as `written` writes it. */
const textAt = (span: WordSpan, written: string): string =>
  span.pieces?.map((piece) => written.slice(piece.start, piece.end)).join("") ??
  span.written?.map((offset) => written[offset]).join("") ??
  written.slice(span.start, span.end);

/** A span widened to whole escapes; one named by the offset of each character is as it is. */
const wholeSpan = (text: string, span: WordSpan): WordSpan =>
  span.written !== undefined || span.pieces !== undefined ? span : wholeWordSpan(text, span);

/** A finding whose step names its words by the Source, at whole escapes. */
export function sourceNamedFinding(finding: Finding, text: string): Finding {
  const { wordSpan, blockerSpan } = finding;
  const whole = {
    ...finding,
    ...(wordSpan === undefined ? {} : { wordSpan: wholeSpan(text, wordSpan) }),
    ...(blockerSpan === undefined ? {} : { blockerSpan: wholeSpan(text, blockerSpan) }),
  };
  return writtenFinding(whole, text);
}
