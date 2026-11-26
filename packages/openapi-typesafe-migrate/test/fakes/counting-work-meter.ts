import type { WorkMeter } from "../../src/domain/work-meter.js";

/** A meter that adds up the steps it is given. */
export class CountingWorkMeter implements WorkMeter {
  steps = 0;

  add(steps: number): void {
    this.steps += steps;
  }
}

/** The input sizes a growth check compares: N and 4N. */
export const GROWTH_FACTOR = 4;
/**
 * The most the steps may grow from N to 4N. Linear work grows 4 times and work that grows with
 * the square 16 times; the room above 4 is for fixed costs and a logarithm (binary search).
 */
export const LINEAR_GROWTH_LIMIT = 6;

/** The steps `run` takes at N and at 4N, and how many times more the larger one takes. */
export async function stepGrowth(
  run: (size: number, meter: CountingWorkMeter) => unknown,
  base: number,
): Promise<{ small: number; large: number; growth: number }> {
  const small = new CountingWorkMeter();
  await run(base, small);
  const large = new CountingWorkMeter();
  await run(base * GROWTH_FACTOR, large);
  return { small: small.steps, large: large.steps, growth: large.steps / Math.max(small.steps, 1) };
}
