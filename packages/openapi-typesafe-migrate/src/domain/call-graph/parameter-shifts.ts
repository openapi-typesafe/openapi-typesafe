/**
 * What the sure `shift` commands of a body drop before a place reads its parameters
 * (docs/architecture/migrate-call-graph.md, "Positions"). `shift` and `shift 1` always leave the
 * words from the next one. `shift 2` drops two words only where there are two: given one, bash
 * fails it and drops none (a POSIX shell exits). What it drops depends on the words the shifts
 * before it left, so its count is kept, in order, and each call answers it by its own words
 * (caller-slots.ts).
 */
export interface ParameterShift {
  /** The counts to drop in order, up to the last one above 1. */
  readonly drops: readonly number[];
  /** The words that the shifts by one after those drop. */
  readonly words: number;
}

export const NO_SHIFT: ParameterShift = { drops: [], words: 0 };

/**
 * The most counts a place keeps, and their largest sum. They bound the work only: a body has a
 * state for each different list of counts (caller-pass.ts). Past them the words are unknown.
 */
const MAX_DROPS = 3;
const MAX_DROPPED = 16;

/** A shift followed by a `shift` of `count` words; undefined past the bounds above. */
export function thenShift(
  { drops, words }: ParameterShift,
  count: number,
): ParameterShift | undefined {
  if (count <= 1) {
    return { drops, words: words + count };
  }
  if (drops.length + words >= MAX_DROPS) {
    return undefined;
  }
  const next = [...drops, ...Array.from({ length: words }, () => 1), count];
  const dropped = next.reduce((sum, one) => sum + one, 0);
  return dropped > MAX_DROPPED ? undefined : { drops: next, words: 0 };
}
