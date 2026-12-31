import { describe, expect, it } from "vitest";
import { blockGrowth, superlinearSigns } from "../support/executed-blocks.js";

/**
 * Two references per schema to the next one, in values without a type: a walk that entered the
 * shared objects at each of their places would double its work with each schema
 * (`document-walk.ts`).
 */

const SCENARIOS = new URL("./shared-values.ts", import.meta.url);
/** The schemas of the smaller document; at four times as many, a doubling walk never ends. */
const LEVELS = 10;
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 60_000;

describe("shared values growth", { timeout: HANG_GUARD_MS }, () => {
  it.for(["extensions", "unknown keywords"])(
    "openapiTS of schemas that refer twice to the next in %s grows linearly",
    async (keys, { signal }) => {
      const scenario = { module: SCENARIOS, name: "doublingRun", input: keys };

      const growth = await blockGrowth(scenario, LEVELS, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );
});
