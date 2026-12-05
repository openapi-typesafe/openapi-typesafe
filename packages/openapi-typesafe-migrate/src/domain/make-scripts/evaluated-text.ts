import type { TextRange } from "../make-line-text.js";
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

/** How many times make expands the text at `offset` before eval reads it. */
const expansionsAt = (expanded: readonly TextRange[], offset: number): number =>
  expanded.filter(({ start, end }) => start <= offset && offset < end).length;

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

/** The text of `range` as make leaves it for eval, with its map to `text`. */
export function evaluatedMakeText(
  text: string,
  range: TextRange,
  expanded: readonly TextRange[],
): DerivedText {
  const builder = new DerivedTextBuilder(text, range.start);
  let copied = range.start;
  for (let at = text.indexOf(DOLLAR, copied); at !== -1 && at < range.end; ) {
    builder.copy(copied, at);
    const runEnd = dollarRunEnd(text, at, range.end);
    appendDollars(builder, at, runEnd - at, expansionsAt(expanded, at));
    copied = runEnd;
    at = text.indexOf(DOLLAR, copied);
  }
  builder.copy(copied, range.end);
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
