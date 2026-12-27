import { dollarIn, type TextRange } from "../make-line-text.js";
import { type DerivedText, DerivedTextBuilder } from "../source/source-map.js";

/**
 * The text that `$(eval …)` reads, as make leaves it (ADR-048 step 4: eval is expand, then
 * parse). Make expands eval text before eval reads it: each `$$` becomes one `$`, and a
 * reference is filled with its value. Text that an eval inside eval text reads is expanded once
 * more per level (`$$$$` is a `$` two levels in). A reference stays as written, so that the
 * recipe that eval makes reads it as a hole: its value is not certain (a command line can set
 * it). The derived text is parsed again as Makefile lines, with a map back to the Source.
 */

/** The texts that eval reads, and where make expands text before eval reads it. */
export interface MakeEvaluation {
  readonly read: readonly TextRange[];
  readonly expanded: readonly TextRange[];
}

const DOLLAR = "$";

/**
 * How many times make expands the text at each offset before eval reads it: the expanded ranges
 * by their starts and by their ends, sorted once, so each offset is two binary searches. A
 * Makefile with an eval call per text eval reads has as many ranges as texts, and a filter
 * over all of them at each `$` would make the work grow with the square of the calls.
 */
export interface ExpansionLevels {
  readonly starts: readonly number[];
  readonly ends: readonly number[];
}

const ascending = (left: number, right: number): number => left - right;

/** The levels of the expanded ranges `expanded`. */
export const expansionLevels = (expanded: readonly TextRange[]): ExpansionLevels => ({
  starts: expanded.map(({ start }) => start).sort(ascending),
  ends: expanded.map(({ end }) => end).sort(ascending),
});

/** How many of the sorted `values` are at most `offset`. */
function countUpTo(values: readonly number[], offset: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((values[middle] as number) <= offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** How many ranges hold `offset`: those that start at or before it and end after it. */
const expansionsAt = ({ starts, ends }: ExpansionLevels, offset: number): number =>
  countUpTo(starts, offset) - countUpTo(ends, offset);

/** Whether make expands any of `range` before eval reads it: a range starts before its end. */
export const isExpandedIn = ({ starts, ends }: ExpansionLevels, range: TextRange): boolean =>
  countUpTo(starts, range.end - 1) > countUpTo(ends, range.start);

/** Where a run of `$` that starts at `start` ends, before `end`. */
function dollarRunEnd(text: string, start: number, end: number): number {
  let at = start;
  while (at < end && text[at] === DOLLAR) {
    at++;
  }
  return at;
}

/**
 * Appends a run of `count` dollars expanded `levels` times: each expansion makes a pair one `$`
 * and keeps a last single one, which starts a reference. Each `$` left covers the dollars of the
 * Source it comes from.
 */
function appendDollars(builder: DerivedTextBuilder, start: number, count: number, levels: number) {
  const width = 2 ** levels;
  const left = Math.ceil(count / width);
  if (left === count) {
    builder.copy(start, start + count);
    return;
  }
  for (let index = 0; index < left; index++) {
    const at = start + index * width;
    builder.write(DOLLAR, at, Math.min(width, start + count - at));
  }
}

/**
 * The text that stands for a hole of a range: an eval call, which expands to empty text, read as
 * one make reference, so the words on both sides stay one word with a hole in it.
 */
const HOLE_TEXT = "$(eval)";

/** Append the text of `segment` of `text` as make leaves it for eval. */
function appendSegment(
  builder: DerivedTextBuilder,
  text: string,
  segment: TextRange,
  levels: ExpansionLevels,
): void {
  let copied = segment.start;
  for (let at = dollarIn(text, copied, segment.end); at !== -1; ) {
    builder.copy(copied, at);
    const runEnd = dollarRunEnd(text, at, segment.end);
    appendDollars(builder, at, runEnd - at, expansionsAt(levels, at));
    copied = runEnd;
    at = dollarIn(text, copied, segment.end);
  }
  builder.copy(copied, segment.end);
}

/**
 * The text of `range` as make leaves it for eval, with its map to `text`. Each of its `holes`,
 * sorted and inside it, is read as one make reference (HOLE_TEXT) placed at the hole's start.
 */
export function evaluatedMakeText(
  text: string,
  range: TextRange & { readonly holes?: readonly TextRange[] },
  levels: ExpansionLevels,
): DerivedText {
  const builder = new DerivedTextBuilder(text, range.start);
  let at = range.start;
  for (const hole of range.holes ?? []) {
    appendSegment(builder, text, { start: at, end: hole.start }, levels);
    for (const char of HOLE_TEXT) {
      builder.write(char, hole.start);
    }
    at = hole.end;
  }
  appendSegment(builder, text, { start: at, end: range.end }, levels);
  return builder.build();
}

/**
 * The texts that eval reads, each once (two evals may read one value). A text inside another is
 * read on its own too: in the outer text it is the argument of an eval call, which no rule
 * line holds, and the expansions of the outer levels are counted at each offset.
 */
export function uniqueRanges(ranges: readonly TextRange[]): TextRange[] {
  const seen = new Set<string>();
  return ranges.filter(({ start, end }) => {
    const key = `${start}:${end}`;
    const isNew = !seen.has(key);
    seen.add(key);
    return isNew;
  });
}
