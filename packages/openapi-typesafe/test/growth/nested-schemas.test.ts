import { describe, expect, it } from "vitest";
import {
  blockGrowth,
  SQUARE_GROWTH_LIMIT,
  superlinearFunctions,
  superlinearSigns,
} from "../support/executed-blocks.js";
import { NESTINGS, nestedEnumRun, nestedRun } from "./nested-schemas.js";
import { writtenJsonLength } from "./written-json.js";

/**
 * Schemas nested in each other. Where a schema is among those of its location was once a text
 * that held the text of the level above it, so 27 nested arrays failed with "Invalid string
 * length" (`shared-slots.ts`).
 */

const SCENARIOS = new URL("./nested-schemas.ts", import.meta.url);
/** The levels of the smaller schema; the others have two and four times as many. */
const LEVELS = 40;
/** The nesting that `docs/advanced.md` promises. */
const SUPPORTED_LEVELS = 300;
/** Nestings whose levels all have one location, so nothing but the level count grows. */
const ONE_LOCATION_NESTINGS = ["arrays", "records", "tuples"];
/** Nestings without `allOf`: the discriminator scan writes the pointer of each `allOf`. */
const POINTERLESS_NESTINGS = ["arrays", "objects", "records", "tuples", "unions"];
/**
 * Nestings that are not one composition. With `--enum` each level of a composition reads every
 * part below it (`base-parts.ts`), so nested compositions take the square of their depth. Each
 * of those parts must cost the same however deep it is: one that held the path, the key and the
 * rank of its place took the cube, 3.6 GB at 550 levels.
 */
const SEPARATE_NESTINGS = ["arrays", "objects", "records", "tuples"];
const COMPOSITIONS = ["unions", "intersections"];
/** The square of the levels grows four times when they double, and the cube eight times. */
const SQUARE_TEXT_GROWTH_LIMIT = 5;
/** The functions that write a pointer. */
const POINTER_WRITERS = /json-pointer\.ts/;
/** Linear text doubles with the levels. */
const LINEAR_TEXT_GROWTH_LIMIT = 2.5;
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 120_000;

describe("nested schema growth", { timeout: HANG_GUARD_MS }, () => {
  it.for(POINTERLESS_NESTINGS)(
    "openapiTS of nested %s grows linearly",
    async (nesting, { signal }) => {
      const scenario = { module: SCENARIOS, name: "nestedRun", input: nesting };

      const growth = await blockGrowth(scenario, LEVELS, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  it.for(SEPARATE_NESTINGS)(
    "openapiTS of nested %s with --enum grows linearly",
    async (nesting, { signal }) => {
      const scenario = { module: SCENARIOS, name: "nestedEnumRun", input: nesting };

      const growth = await blockGrowth(scenario, LEVELS, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  it.for(COMPOSITIONS)(
    "openapiTS of nested %s with --enum grows at most with the square, and writes each path once",
    async (nesting, { signal }) => {
      const scenario = { module: SCENARIOS, name: "nestedEnumRun", input: nesting };

      const growth = await blockGrowth(scenario, LEVELS, signal);
      const functions = await superlinearFunctions(scenario, LEVELS, signal);

      expect(growth.ratio).toBeLessThan(SQUARE_GROWTH_LIMIT);
      expect(functions.filter((name) => POINTER_WRITERS.test(name))).toEqual([]);
    },
  );

  it.each(COMPOSITIONS)("openapiTS of nested %s writes keys of one length", async (nesting) => {
    const small = await writtenJsonLength(() => nestedEnumRun(LEVELS, nesting));
    const large = await writtenJsonLength(() => nestedEnumRun(2 * LEVELS, nesting));

    expect(large / small).toBeLessThan(SQUARE_TEXT_GROWTH_LIMIT);
  });

  it.each(ONE_LOCATION_NESTINGS)("openapiTS of nested %s writes linear keys", async (nesting) => {
    const small = await writtenJsonLength(() => nestedEnumRun(LEVELS, nesting));
    const large = await writtenJsonLength(() => nestedEnumRun(2 * LEVELS, nesting));

    expect(large / small).toBeLessThan(LINEAR_TEXT_GROWTH_LIMIT);
  });

  it.each(NESTINGS)("openapiTS types %s nested as deeply as documented", async (nesting) => {
    expect(await nestedRun(SUPPORTED_LEVELS, nesting)).toContain('"deepest value"');
    expect(await nestedEnumRun(SUPPORTED_LEVELS, nesting)).toContain('"deepest value"');
  });
});
