import { describe, expect, it } from "vitest";
import { executedBlocks, superlinearFunctions, superlinearSigns } from "./support/executed-blocks.js";

/** The counter the growth checks read (support/executed-blocks.ts). */

const CHAIN = { module: new URL("./growth/enum-base-shapes.ts", import.meta.url), name: "unionChain" };
const CHAIN_SIZES = [20, 40];
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 60_000;

describe("executedBlocks", () => {
  it("executedBlocks counts a run the same each time", { timeout: HANG_GUARD_MS }, async ({ signal }) => {
    const first = await executedBlocks(CHAIN, CHAIN_SIZES, signal);
    const second = await executedBlocks(CHAIN, CHAIN_SIZES, signal);

    expect(second).toEqual(first);
    expect(first[1]).toBeGreaterThan(first[0] ?? 0);
  });
});

describe("superlinearFunctions", () => {
  const FIXTURES = new URL("./support/growth-fixtures.ts", import.meta.url);
  const SIZE = 20;

  it("superlinearFunctions of linear calls is empty", { timeout: HANG_GUARD_MS }, async ({ signal }) => {
    const linear = { module: FIXTURES, name: "linearCalls" };

    expect(await superlinearFunctions(linear, SIZE, signal)).toEqual([]);
  });

  it("superlinearFunctions of square calls names the function", { timeout: HANG_GUARD_MS }, async ({ signal }) => {
    const square = { module: FIXTURES, name: "squareCalls" };

    const functions = await superlinearFunctions(square, SIZE, signal);

    expect(functions).toEqual([
      expect.stringMatching(/^domain\/ir\/property-name\.ts toPropertyName@\d+ curvature 0\.\d+$/),
    ]);
  });
});

describe("superlinearSigns", () => {
  it("superlinearSigns of linear growth is empty", () => {
    expect(superlinearSigns({ ratio: 4, curvature: 0 })).toEqual([]);
  });

  it("superlinearSigns of a square term under the ratio limit names the curvature", () => {
    expect(superlinearSigns({ ratio: 4.3, curvature: 0.04 })).toEqual(["curvature 0.04 >= 0.01"]);
  });

  it("superlinearSigns of a steep growth names the ratio", () => {
    expect(superlinearSigns({ ratio: 10.6, curvature: 0 })).toEqual(["4N / N ratio 10.6 >= 6"]);
  });
});
