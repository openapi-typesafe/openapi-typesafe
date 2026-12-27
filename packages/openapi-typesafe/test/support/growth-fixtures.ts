import { toPropertyName } from "../../src/domain/ir/property-name.js";

/**
 * Scenarios with a known growth for the tests of the block counter (`executed-blocks.ts`): one
 * function of the sources called a linear and a square number of times.
 */

/** `toPropertyName` called `size` times. */
export function linearCalls(size: number): number {
  let names = 0;
  for (let at = 0; at < size; at += 1) {
    names += toPropertyName(at).kind.length;
  }
  return names;
}

/** `toPropertyName` called `size` times, then `size²` times more. */
export function squareCalls(size: number): number {
  let names = linearCalls(size);
  for (let at = 0; at < size; at += 1) {
    names += linearCalls(size);
  }
  return names;
}
