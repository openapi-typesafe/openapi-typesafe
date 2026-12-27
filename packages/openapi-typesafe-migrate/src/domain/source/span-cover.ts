import type { Span } from "./span.js";

/** The index of the last of the sorted numbers that is at most `offset`, or 0. */
export function lastAtMost(sorted: readonly number[], offset: number): number {
  let low = 0;
  let high = sorted.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    [low, high] = (sorted[middle] ?? 0) <= offset ? [middle, high] : [low, middle - 1];
  }
  return low;
}

/** Whether any of many offsets is inside a span, each end included, in log time per span. */
export function offsetsInSpan(offsets: readonly number[]): (span: Span) => boolean {
  const sorted = [...offsets].sort((left, right) => left - right);
  return ({ start, end }) => {
    const last = sorted[lastAtMost(sorted, end)];
    return last !== undefined && last >= start && last <= end;
  };
}

/**
 * Whether an offset is inside any of many spans, each end included, in log time per question:
 * the spans are sorted and merged once, so nested or overlapping spans (a command and the
 * command of its substitution) cover their union.
 */
export function spanCover(spans: readonly Span[]): (offset: number) => boolean {
  const merged: { start: number; end: number }[] = [];
  for (const { start, end } of [...spans].sort((left, right) => left.start - right.start)) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      merged.push({ start, end });
    }
  }
  const starts = merged.map(({ start }) => start);
  return (offset) => {
    const span = merged[lastAtMost(starts, offset)];
    return span !== undefined && offset >= span.start && offset <= span.end;
  };
}
