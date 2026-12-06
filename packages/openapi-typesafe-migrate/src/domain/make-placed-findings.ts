import type { Finding, Locate } from "./argument-findings.js";
import type { OffsetIn } from "./make-source-reads.js";
import type { Span } from "./source/span.js";
import type { TextEdit } from "./text-edits.js";
import type { WordSpan } from "./word-places.js";

/**
 * The findings of a joined Makefile placed in one read of a file it includes: the offsets of the
 * joined text become the offsets of the file's own text (makefile-reading.ts).
 */

/** A span of the joined text as a span of one read file, or undefined for another file. */
function placedSpan(span: Span, offsetIn: OffsetIn): Span | undefined {
  const start = offsetIn(span.start);
  const last = offsetIn(Math.max(span.start, span.end - 1));
  return start === undefined || last === undefined
    ? undefined
    : { start, end: span.end > span.start ? last + 1 : start };
}

/** An edit of the joined text as an edit of one read file, or undefined for another file. */
function placedEdit(edit: TextEdit, offsetIn: OffsetIn): TextEdit | undefined {
  const span = placedSpan(edit, offsetIn);
  return span === undefined ? undefined : { ...span, text: edit.text };
}

/** Where a step word of the joined text is written in one read file, or undefined. */
function placedWordSpan(wordSpan: WordSpan, offsetIn: OffsetIn): WordSpan | undefined {
  const span = placedSpan(wordSpan, offsetIn);
  const written = wordSpan.written?.map(offsetIn);
  if (span === undefined || written?.includes(undefined)) {
    return undefined;
  }
  return written === undefined ? span : { ...span, written: written as number[] };
}

/** A finding of the joined text placed in one read of the migrated file. */
export function placedIn(found: Finding, offsetIn: OffsetIn): Finding {
  const { edit, wordSpan, ...finding } = found;
  const placed = edit === undefined ? undefined : placedEdit(edit, offsetIn);
  const word = wordSpan === undefined ? undefined : placedWordSpan(wordSpan, offsetIn);
  const offset = offsetIn(finding.offset) ?? 0;
  return {
    ...finding,
    offset,
    ...(placed === undefined ? {} : { edit: placed }),
    ...(word === undefined ? {} : { wordSpan: word }),
  };
}

/** A finding of another read's command, named by the place of its word in this read. */
export function relocated(found: Finding, locate: Locate): Finding {
  const { change } = found;
  return change !== undefined && "location" in change
    ? { ...found, change: { ...change, location: locate(found.offset) } }
    : found;
}
