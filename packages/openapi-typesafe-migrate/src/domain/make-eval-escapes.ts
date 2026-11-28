import type { Finding } from "./argument-findings.js";
import { maskedExpansion } from "./expansion-masks.js";
import type { TextRange } from "./make-line-text.js";
import { referenceCloses } from "./make-reference-closes.js";

/**
 * Make expands the text that `$(eval …)` reads once before eval reads it, which turns each
 * `$$` into `$` (make-evaluations.ts). These functions give that text at the same offsets.
 */

/** A run of two or more `$`: make reads its pairs from the left, each `$$` an escaped `$`. */
const DOLLAR_RUN_RE = /\$\$+/g;
const DOLLAR = "$";
const BLANK = " ";
/** A character that parts a run of `$` after it from the text before: a blank or an operator. */
const WORD_BREAK_RE = /[\s;&|()<>]/;

/**
 * A run of `$` as make's expansion leaves it: each pair from the left is one `$`, and an odd last
 * `$` starts a reference. The blanks that keep the offsets go before the run, so the `$` that are
 * left stay next to the text they expand: `$$$$GEN` is `  $$GEN`, the shell's `$GEN` in a recipe.
 */
function expandedRun(run: string): string {
  const pairs = Math.floor(run.length / 2);
  return `${BLANK.repeat(pairs)}${DOLLAR.repeat(run.length - pairs)}`;
}

/**
 * A range of eval text with each run of `$` as make's expansion leaves it (`expandedRun`). A
 * run glued to the text before it (any character but a blank or an operator) becomes one masked
 * word, as an expansion in a recipe does (expansion-masks.ts), with the reference after it when
 * a close on its logical line ends one right after it: eval leaves an expansion glued there
 * whatever the length of the run (`openapi-typescript$$(V)` is make's `$(V)`,
 * `openapi-typescript$$$$(V)` the recipe's `$$(V)` and `openapi-typescript$$$$V` its `$$V`,
 * which the shell gets as `$(V)` and `$V`). It stays glued to the text before it instead of
 * being parted from it by the blanks that keep the offsets (round 7: `openapi-typescript$$$$V`
 * was read as the name and `$V`, and renamed). A run that starts a word (`$$(GEN) a.yaml`) is
 * read as make leaves it.
 */
export function expandedRange(range: string): string {
  const closes = referenceCloses(range);
  const parts: string[] = [];
  let copiedUpTo = 0;
  for (const { 0: run, index } of range.matchAll(DOLLAR_RUN_RE)) {
    if (index < copiedUpTo) {
      continue;
    }
    const after = index + run.length;
    const isGlued = index > 0 && !WORD_BREAK_RE.test(range[index - 1] as string);
    const referenceStop = isGlued ? (closes.get(after) ?? after) : undefined;
    const replaced =
      referenceStop === undefined ? expandedRun(run) : maskedExpansion(referenceStop - index);
    parts.push(range.slice(copiedUpTo, index), replaced);
    copiedUpTo = referenceStop ?? after;
  }
  parts.push(range.slice(copiedUpTo));
  return parts.join("");
}

/** Where the ranges nested in `ranges[index]` end: the next range that starts after it. */
function nestedEnd(ranges: readonly TextRange[], index: number): number {
  const { end } = ranges[index] as TextRange;
  let after = index + 1;
  while (after < ranges.length && (ranges[after] as TextRange).start < end) {
    after++;
  }
  return after;
}

/**
 * The text from `from` to `to` of `base` (which starts at `offset` of the whole text), with each
 * of `ranges` in it expanded (`expandedRange`), and each range inside one expanded again in the
 * text that the outer expansion leaves. Each level is copied once and its pieces are joined
 * once: copying a group's whole text per range in it cost the square of an eval call that makes
 * many eval calls.
 */
function expandedRanges(
  base: string,
  offset: number,
  span: TextRange,
  ranges: readonly TextRange[],
): string {
  const parts: string[] = [];
  let copiedUpTo = span.start;
  for (let index = 0; index < ranges.length; ) {
    const range = ranges[index] as TextRange;
    const after = nestedEnd(ranges, index);
    const own = expandedRange(base.slice(range.start - offset, range.end - offset));
    parts.push(
      base.slice(copiedUpTo - offset, range.start - offset),
      expandedRanges(own, range.start, range, ranges.slice(index + 1, after)),
    );
    copiedUpTo = range.end;
    index = after;
  }
  parts.push(base.slice(copiedUpTo - offset, span.end - offset));
  return parts.join("");
}

/**
 * The text with each `$$` in `ranges` as the `$` that make's expansion leaves there. A range
 * inside another (eval text that evaluates text) is expanded again after it. A range that starts
 * inside another and ends after it is cut at the end of the outer one.
 */
export function withExpandedEscapes(text: string, ranges: readonly TextRange[]): string {
  const sorted = [...ranges].sort(
    (left, right) => left.start - right.start || right.end - left.end,
  );
  const nested: TextRange[] = [];
  const open: TextRange[] = [];
  for (const range of sorted) {
    while (open.length > 0 && (open.at(-1) as TextRange).end <= range.start) {
      open.pop();
    }
    const outer = open.at(-1);
    const placed =
      outer === undefined ? range : { start: range.start, end: Math.min(range.end, outer.end) };
    nested.push(placed);
    open.push(placed);
  }
  return expandedRanges(text, 0, { start: 0, end: text.length }, nested);
}

/**
 * A finding whose word starts after `$` that the expansion turned into blanks keeps them in its
 * span: the word as written starts at the run (`$$$$(B)openapi-typescript`, which eval leaves as
 * `  $$(B)openapi-typescript`). Round 7: a step named the read text, a part of the written word.
 */
export function overExpandedEscapes(finding: Finding, text: string, expanded: string): Finding {
  const span = finding.wordSpan;
  if (span === undefined || span.written !== undefined) {
    return finding;
  }
  let start = span.start;
  while (start > 0 && expanded[start - 1] === BLANK && text[start - 1] === DOLLAR) {
    start--;
  }
  return start === span.start ? finding : { ...finding, wordSpan: { ...span, start } };
}
