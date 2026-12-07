/**
 * A half-open range `[start, end)` of offsets into a file's text, the Source (ADR-048). Every
 * reader keeps its places as spans of the Source, so a step's text is the Source sliced at the
 * span and an edit replaces exactly that span; no derived text is ever shown or written.
 */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** The number of characters a span covers. */
export const spanLength = ({ start, end }: Span): number => end - start;
