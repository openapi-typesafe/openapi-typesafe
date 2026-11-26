import openapiTS, { astToString, type OpenAPI3 } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/**
 * A document of many operations and schemas, for `test/defensive/large-document.test.ts`: the
 * whole run (parse, transform, print) must grow in line with it.
 */

/** One component schema and one operation per index, all different. */
export function largeDocument(operationCount: number): Record<string, unknown> {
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
    const schema = { $ref: `#/components/schemas/Model${index}` };
    const content = { "application/json": { schema } };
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

/** The types of a document of `size` operations, through the real entry point. */
export async function largeDocumentRun(size: number): Promise<string> {
  const document = largeDocument(size) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true }));
}
