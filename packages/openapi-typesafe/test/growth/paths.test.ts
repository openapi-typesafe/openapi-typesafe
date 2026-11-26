import { describe, expect, it } from "vitest";
import { blockGrowth, SQUARE_GROWTH_LIMIT, superlinearSigns } from "../support/executed-blocks.js";
import { PATH_KEY_SHAPES } from "./paths.js";

/**
 * Documents of many paths, through the entry point. Under `--path-params-as-types` the overlap
 * check reads each template's candidate keys only (ADR-047), and the template keys are written
 * into the whole output once; a `$ref` into `paths` reads its own member. The work is the blocks
 * of the sources a run executes (`executed-blocks.ts`).
 */

const SCENARIOS = new URL("./paths.ts", import.meta.url);
/** The key pairs or paths of the smaller document; the others have two and four times as many. */
const PATH_COUNT = 100;
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 120_000;

describe("paths growth", { timeout: HANG_GUARD_MS }, () => {
  it.for(Object.keys(PATH_KEY_SHAPES))(
    "openapiTS of template keys with %s under --path-params-as-types grows linearly",
    async (shape, { signal }) => {
      const scenario = { module: SCENARIOS, name: "pathKeysRun", input: shape };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  it("openapiTS of a $ref into each of many paths grows linearly", async ({ signal }) => {
    const scenario = { module: SCENARIOS, name: "pathRefsRun", input: false };

    const growth = await blockGrowth(scenario, PATH_COUNT, signal);

    expect(superlinearSigns(growth)).toEqual([]);
  });

  // Each pointer checks every index signature of `paths`, as TypeScript intersects all that apply
  // (`signature-index.ts`): the square of the paths, written down in ADR-021 rule 4.
  it("openapiTS of a $ref into each of many template paths grows below a cube", async ({
    signal,
  }) => {
    const scenario = { module: SCENARIOS, name: "pathRefsRun", input: true };

    const growth = await blockGrowth(scenario, PATH_COUNT, signal);

    expect(growth.ratio).toBeLessThan(SQUARE_GROWTH_LIMIT);
  });
});
