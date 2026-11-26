import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import openapiTS, { astToString, type OpenAPI3 } from "../../src/index.js";
import { type CountingWorkMeter, LINEAR_GROWTH_LIMIT, stepGrowth } from "../fakes/counting-work-meter.js";
import { documentWith, generateCompiling } from "./defensive-helpers.js";

/** Enough operations and schemas to make a quadratic step take minutes. */
const OPERATION_COUNT = 5_000;
/** The smaller document of the growth check; the larger has four times its operations. */
const GROWTH_OPERATION_COUNT = 500;
/**
 * The run takes about one second on a laptop and 45 s under coverage at a load of 160. The steps
 * are counted for growth; this bound only stops a hung run.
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

/** One component schema and one operation per index, all different. */
function largeDocument(operationCount = OPERATION_COUNT): Record<string, unknown> {
  const schemas: Record<string, unknown> = {};
  const paths: Record<string, unknown> = {};
  for (let index = 0; index < operationCount; index++) {
    schemas[`Model${index}`] = {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "integer" },
        tags: { type: "array", items: { type: "string", enum: ["a", "b"] } },
      },
    };
    const content = { "application/json": { schema: { $ref: `#/components/schemas/Model${index}` } } };
    paths[`/models${index}/{id}`] = {
      get: {
        operationId: `getModel${index}`,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { 200: { description: "OK", content } },
      },
    };
  }
  return documentWith(schemas, paths);
}

/** The transform of a document of `operationCount` operations, its steps counted. */
async function countedTransform(operationCount: number, meter: CountingWorkMeter): Promise<void> {
  const options = { silent: true };
  const ports = { ...(await defaultGeneratorPorts(options)), workMeter: meter };
  const document = largeDocument(operationCount) as unknown as OpenAPI3;
  const { schema, ctx } = await createDocumentRun(document, options, ports);
  transformSchema(schema, ctx);
}

describe("large documents", () => {
  it(
    "a document with thousands of operations and schemas generates and compiles",
    async () => {
      const output = await generateCompiling(largeDocument());

      expect(output).toContain(`Model${OPERATION_COUNT - 1}: {`);
    },
    HANG_GUARD_MS,
  );

  it(
    "transformSchema reads a document of more operations in linear steps",
    async () => {
      const { growth } = await stepGrowth(countedTransform, GROWTH_OPERATION_COUNT);

      expect(growth).toBeLessThan(LINEAR_GROWTH_LIMIT);
    },
    HANG_GUARD_MS,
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
