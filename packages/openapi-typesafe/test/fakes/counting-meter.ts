import type { WorkMeter } from "../../src/domain/text-search.js";

/** A work meter that adds up what a scan counts (CODING_PRINCIPLES 6.1, rule 7). */
export class CountingMeter implements WorkMeter {
  total = 0;

  count(characters: number): void {
    this.total += characters;
  }
}

/** About the length of text that the linearity tests scan: long enough for a square to show. */
export const LINEAR_TEXT_LENGTH = 10_000;

/** The work that a linear scan may spend on each character of its text. */
export const WORK_PER_CHARACTER = 20;

/**
 * How much more work a scan of twice the text may take. A linear scan takes twice as much; a
 * quadratic one takes four times as much.
 */
export const DOUBLED_TEXT_WORK_RATIO = 2.2;

/** The work of one scan of `unit` repeated to about `length` characters, and the text's length. */
export function workOf(
  scan: (text: string, meter: WorkMeter) => unknown,
  unit: string,
  length: number,
): { readonly work: number; readonly length: number } {
  const text = unit.repeat(Math.ceil(length / unit.length));
  const meter = new CountingMeter();
  scan(text, meter);
  return { work: meter.total, length: text.length };
}
