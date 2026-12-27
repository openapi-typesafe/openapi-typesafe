import { describe, expect, it } from "vitest";
import { blockGrowth, superlinearSigns } from "../support/executed-blocks.js";

const SCENARIOS = new URL("./per-object-enums.ts", import.meta.url);
/** The enums of the smaller run; the others have two and four times as many. */
const ENUM_COUNT = 200;
/** The counts decide this test, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 120_000;

describe("per-object enum growth", () => {
  it(
    "transformSchemaObject of many deduped enums on one context grows linearly",
    async ({ signal }) => {
      const scenario = { module: SCENARIOS, name: "perObjectEnumsRun", input: undefined };

      const growth = await blockGrowth(scenario, ENUM_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
    HANG_GUARD_MS,
  );
});
