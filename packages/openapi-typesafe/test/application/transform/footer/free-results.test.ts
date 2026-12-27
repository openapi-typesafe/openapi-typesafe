import { describe, expect, it } from "vitest";
import { FreeResults } from "../../../../src/application/transform/footer/free-results.js";

/** Results kept only where they expanded no reference (`free-results.ts`). */

/** A budget the computations spend, and results over it. */
function budgeted(): { results: FreeResults<number>; spend: () => void } {
  let spent = 0;
  return { results: new FreeResults<number>(() => spent), spend: () => (spent += 1) };
}

describe("FreeResults", () => {
  it("read of a node computed without spending keeps its result for that depth", () => {
    const { results } = budgeted();
    const node = {};
    let computed = 0;
    const compute = () => ++computed;

    const first = results.read(node, false, compute);
    const again = results.read(node, false, compute);
    const deep = results.read(node, true, compute);

    expect([first, again, deep]).toEqual([1, 1, 2]);
  });

  it("read of a node whose computation spends computes it each time", () => {
    const { results, spend } = budgeted();
    const node = {};
    let computed = 0;
    const compute = () => {
      spend();
      return ++computed;
    };

    expect([results.read(node, false, compute), results.read(node, false, compute)]).toEqual([
      1, 2,
    ]);
  });
});
