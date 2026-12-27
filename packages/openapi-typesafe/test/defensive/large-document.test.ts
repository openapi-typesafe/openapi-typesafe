import { describe, expect, it } from "vitest";
import openapiTS, { astToString } from "../../src/index.js";
import { largeDocument } from "../growth/large-document.js";
import { blockGrowth, superlinearSigns } from "../support/executed-blocks.js";
import { documentWith, generateCompiling } from "./defensive-helpers.js";

/** Enough operations and schemas to make a quadratic step take minutes. */
const OPERATION_COUNT = 5_000;
/** The smaller document of the growth check; the larger has four times its operations. */
const GROWTH_OPERATION_COUNT = 250;
const GROWTH_SCENARIOS = new URL("../growth/large-document.ts", import.meta.url);
/**
 * The run takes about one second on a laptop and 45 s under coverage at a load of 160. The
 * executed blocks decide the growth check; this bound only stops a hung run.
 */
const HANG_GUARD_MS = 300_000;

/**
 * Past the arguments a call takes in V8 (about 125,000): a list this long that a step spreads into
 * a call (`push(...items)`) throws a RangeError.
 */
const WIDE_LIST_LENGTH = 150_000;

const wideList = <T>(item: (index: number) => T): T[] =>
  Array.from({ length: WIDE_LIST_LENGTH }, (_, index) => item(index));

/**
 * Schemas with one list as long as WIDE_LIST_LENGTH: every walk of the document visits the enum,
 * and the comment step reads the examples. An `anyOf` of that length takes the same walk and makes
 * a union of 150,000 members, which takes seconds and slows the other tests on a CI runner.
 */
const WIDE_SCHEMAS: readonly { name: string; schema: Record<string, unknown> }[] = [
  { name: "an enum", schema: { type: "string", enum: wideList((index) => `v${index}`) } },
  { name: "examples", schema: { type: "string", examples: wideList((index) => `v${index}`) } },
];

describe("large documents", () => {
  it(
    "a document with thousands of operations and schemas generates and compiles",
    async () => {
      const output = await generateCompiling(largeDocument(OPERATION_COUNT));

      expect(output).toContain(`Model${OPERATION_COUNT - 1}: {`);
    },
    HANG_GUARD_MS,
  );

  it.for([
    ["default options", {}],
    ["an enum declaration per model", { enum: true, enumValues: true }],
    ["an enum per model, each deduped", { enum: true, dedupeEnums: true }],
  ] as const)(
    "openapiTS generates a document of more operations with %s in linear steps",
    { timeout: HANG_GUARD_MS },
    async ([_name, options], { signal }) => {
      const scenario = { module: GROWTH_SCENARIOS, name: "largeDocumentRun", input: options };

      const growth = await blockGrowth(scenario, GROWTH_OPERATION_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );
});

describe("wide lists", () => {
  it.each(WIDE_SCHEMAS)(
    "a schema with $name of 150,000 items generates",
    async ({ schema }) => {
      const source = documentWith({ Wide: schema });

      const output = astToString(await openapiTS(source as never, { silent: true }));

      expect(output).toContain(`v${WIDE_LIST_LENGTH - 1}`);
    },
    HANG_GUARD_MS,
  );
});
