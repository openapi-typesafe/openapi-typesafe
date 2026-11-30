import type { Finding } from "../argument-findings.js";
import type { Span } from "../source/span.js";
import { writtenFinding } from "../written-step-words.js";

/**
 * A step names its word as the Source writes it (ADR-048): `Source.slice(span)` from the word's
 * first character to its last. A word of a nested script may start or end at a character that
 * an escape or a quote of an outer layer writes, so the span is widened to whole escape pairs
 * (`\$`, `\"`) and to the whole `'\''` that writes a single quote inside single quotes: the
 * named text never starts or ends inside one.
 */

const BACKSLASH = "\\";
const QUOTE = "'";
const QUOTE_ESCAPE = "\\'";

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

/** A word's span in the Source widened to whole escapes and quote escapes. */
export const wholeWordSpan = (text: string, span: Span): Span => ({
  start: wholeStart(text, span.start),
  end: wholeEnd(text, span.end),
});

/** A finding whose step names its word by the Source, at whole escapes. */
export function sourceNamedFinding(finding: Finding, text: string): Finding {
  const { wordSpan } = finding;
  const whole =
    wordSpan === undefined ? finding : { ...finding, wordSpan: wholeWordSpan(text, wordSpan) };
  return writtenFinding(whole, text);
}
