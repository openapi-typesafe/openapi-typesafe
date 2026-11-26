import { describe, expect, it } from "vitest";
import { blockGrowth, superlinearSigns } from "../support/executed-blocks.js";
import { PATH_KEY_SHAPES } from "./paths.js";

/**
 * Documents of many paths, through the entry point. Under `--path-params-as-types` the overlap
 * check reads each template's candidate keys only (ADR-047), and the template keys are written
 * into the whole output once; a `$ref` into `paths` reads its own member or the signatures
 * that may apply to it. The work is the blocks of the sources a run executes
 * (`executed-blocks.ts`).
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

  // A pointer into a templated path reads only the index signatures whose first text starts its
  // key (`signature-candidates.ts`), not every signature of `paths`.
  it.for([
    ["paths", false],
    ["template paths under --path-params-as-types", true],
  ] as const)(
    "openapiTS of a $ref into each of many %s grows linearly",
    async ([_name, isTemplated], { signal }) => {
      const scenario = { module: SCENARIOS, name: "pathRefsRun", input: isTemplated };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );
});
