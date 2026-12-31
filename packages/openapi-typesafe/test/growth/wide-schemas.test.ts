import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3 } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";
import {
  blockGrowth,
  GROWTH_FACTOR,
  LINEAR_GROWTH_LIMIT,
  superlinearSigns,
} from "../support/executed-blocks.js";
import { countingReads } from "./counting-reads.js";
import { iteratedSetEntries } from "./iterated-sets.js";
import { PART_SHAPE_NAMES, wideBaseEnumRun, wideObject, wideObjectRun } from "./wide-schemas.js";

/**
 * An object of many properties and an enum of many values, through the entry point. The work is
 * the blocks of the sources a run executes (`executed-blocks.ts`). A lookup of each property in
 * the `required` list is work inside a native built-in (`Array.prototype.includes`) that the
 * block count does not see, so a proxy counts the reads of that list instead: one pass per
 * property would read it N times.
 */

const SCENARIOS = new URL("./wide-schemas.ts", import.meta.url);
/** The properties of the smaller object; the others have two and four times as many. */
const PROPERTY_COUNT = 500;
/** The parts of the smaller `allOf`. */
const PART_COUNT = 100;
/** The values of the smaller enum. */
const ENUM_VALUES = 500;
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 120_000;

/** The reads a whole run makes of the `required` list of an object of `size` properties. */
async function requiredReadsAt(size: number): Promise<number> {
  const object = wideObject(size, "required");
  const required = countingReads(object.required as string[]);
  const document = documentWith({ O: { ...object, required: required.value } });

  const output = astToString(await openapiTS(document as unknown as OpenAPI3, { silent: true }));

  expect(output).toContain(`p${size - 1}: string;`);
  return required.reads();
}

describe("wide object growth", { timeout: HANG_GUARD_MS }, () => {
  it.for(["required", "optional"] as const)(
    "openapiTS of an object of many %s properties grows linearly",
    async (requirement, { signal }) => {
      const scenario = { module: SCENARIOS, name: "wideObjectRun", input: requirement };

      const growth = await blockGrowth(scenario, PROPERTY_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  it("openapiTS reads the required list of an object of many properties linearly", async () => {
    const small = await requiredReadsAt(PROPERTY_COUNT);
    const large = await requiredReadsAt(PROPERTY_COUNT * GROWTH_FACTOR);

    expect(large / small).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  // The object rule reads `required` into a set once and asks it per property; a copy of the set
  // per property (`[...required].includes(key)`) reads it N times.
  it("openapiTS iterates sets linearly for an object of many required properties", async () => {
    const small = await iteratedSetEntries(() => wideObjectRun(PROPERTY_COUNT, "required"));
    const large = await iteratedSetEntries(() =>
      wideObjectRun(PROPERTY_COUNT * GROWTH_FACTOR, "required"),
    );

    expect(large / small).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it.for([
    ["unions of literals", {}],
    ["--enum", { enum: true }],
  ] as const)(
    "openapiTS of an enum of many values as %s grows linearly",
    async ([_name, options], { signal }) => {
      const scenario = { module: SCENARIOS, name: "wideEnumRun", input: options };

      const growth = await blockGrowth(scenario, ENUM_VALUES, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  // Each part has all the others as its bases (`sibling-parts.ts`): a step into every one of them
  // for each part takes the square of the parts, seven seconds for 3,000.
  it.for(PART_SHAPE_NAMES)(
    "openapiTS of an allOf of many parts with %s each grows linearly",
    async (shape, { signal }) => {
      const scenario = { module: SCENARIOS, name: "wideAllOfRun", input: shape };

      const growth = await blockGrowth(scenario, PART_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  // Each value of the place is looked up in a set of the base's values (`JsonValueSet`), not
  // found by a scan of the base's list.
  it("openapiTS of an enum of many values over a base enum of them grows linearly", async ({
    signal,
  }) => {
    const scenario = { module: SCENARIOS, name: "wideBaseEnumRun", input: null };

    const growth = await blockGrowth(scenario, ENUM_VALUES, signal);

    expect(superlinearSigns(growth)).toEqual([]);
  });

  // The set of the base's values is asked per value; a copy of it per question
  // (`[...values].includes`) reads it N times, which the block counter does not see.
  it("openapiTS of an enum over a base enum of its values iterates sets linearly", async () => {
    const small = await iteratedSetEntries(() => wideBaseEnumRun(ENUM_VALUES));
    const large = await iteratedSetEntries(() => wideBaseEnumRun(ENUM_VALUES * GROWTH_FACTOR));

    expect(large / small).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });
});
