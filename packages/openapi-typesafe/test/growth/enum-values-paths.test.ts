import { describe, expect, it } from "vitest";
import { blockGrowth, superlinearFunctions, superlinearSigns } from "../support/executed-blocks.js";
import { COVERED_PATH_SHAPES, coveredPathsRun } from "./enum-values-paths.js";

const SCENARIOS = new URL("./enum-values-paths.ts", import.meta.url);
/** The steps of the smaller document; the others have two and four times as many. */
const STEP_COUNT = 100;
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 120_000;

describe("--enum-values growth over covered paths", { timeout: HANG_GUARD_MS }, () => {
  it.for(Object.keys(COVERED_PATH_SHAPES))(
    "openapiTS of enums in many paths, %s, grows linearly in every function",
    async (shape, { signal }) => {
      const scenario = { module: SCENARIOS, name: "coveredPathsRun", input: shape };

      const growth = await blockGrowth(scenario, STEP_COUNT, signal);
      const functions = await superlinearFunctions(scenario, STEP_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
      expect(functions).toEqual([]);
    },
  );

  it.each(Object.keys(COVERED_PATH_SHAPES))(
    "openapiTS of enums in paths, %s, types an array with its own values",
    async (shape) => {
      expect(await coveredPathsRun(2, shape)).toMatch(/ReadonlyArray<"value of/);
    },
  );
});
