import { MigrationBugError } from "../migration-bug.js";

/**
 * A half-open range `[start, end)` of offsets into a file's text, the Source (ADR-048). Every
 * reader keeps its places as spans of the Source, so a step's text is the Source sliced at the
 * span and an edit replaces exactly that span; no derived text is ever shown or written.
 */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** The span from `start` to `end`. A reversed or negative range is a bug of its reader. */
export function spanOf(start: number, end: number): Span {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
    throw new MigrationBugError(`invalid span [${start}, ${end})`);
  }
  return { start, end };
}

/** The number of characters a span covers. */
export const spanLength = ({ start, end }: Span): number => end - start;

/** The text at a span. */
export const spanText = (text: string, { start, end }: Span): string => text.slice(start, end);

/** Whether `inner` lies within `outer`. */
export const isWithin = (inner: Span, outer: Span): boolean =>
  outer.start <= inner.start && inner.end <= outer.end;
