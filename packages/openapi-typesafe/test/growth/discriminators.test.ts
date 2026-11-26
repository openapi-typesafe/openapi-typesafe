import { describe, expect, it } from "vitest";
import { blockGrowth, superlinearSigns } from "../support/executed-blocks.js";

/**
 * Discriminators of many members, through the entry point: the scan once read every member for
 * each member of an owner (an index per owner now), and the conflict check every mapping entry for
 * each member. The work is the blocks of the sources a run executes (`executed-blocks.ts`).
 */

const SCENARIOS = new URL("./discriminators.ts", import.meta.url);
/** The members of the smaller document; the others have two and four times as many. */
const MEMBER_COUNT = 100;
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 120_000;

describe("discriminators growth", { timeout: HANG_GUARD_MS }, () => {
  it.for([
    ["default fixes", {}],
    ["discriminator-values", { fix: ["discriminator-values"] }],
  ] as const)(
    "openapiTS of an inherited discriminator of many mapped members with %s grows linearly",
    async ([_name, options], { signal }) => {
      const scenario = { module: SCENARIOS, name: "inheritedMembersRun", input: options };

      const growth = await blockGrowth(scenario, MEMBER_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  it("openapiTS of a discriminator whose members all conflict grows linearly", async ({
    signal,
  }) => {
    const scenario = { module: SCENARIOS, name: "conflictingMembersRun" };

    const growth = await blockGrowth(scenario, MEMBER_COUNT, signal);

    expect(superlinearSigns(growth)).toEqual([]);
  });
});
