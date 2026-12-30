import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { withInvalidObjectsReported } from "../../src/api/invalid-object-errors.js";
import openapiTS, { astToString, isOpenAPITypesafeError } from "../../src/index.js";
import { generationFailure } from "./defensive-helpers.js";

/**
 * A value of a wrong kind that the lint lets through (`get:` without a value) is an error of the
 * document with its place, not a `TypeError` that the CLI reports as a bug.
 */

const CODE = "SCHEMA_OBJECT_INVALID";

function documentOf(parts: Record<string, unknown>): Record<string, unknown> {
  return { openapi: "3.1.0", info: { title: "a", version: "1" }, paths: {}, ...parts };
}

const pathOf = (pathItem: unknown) => documentOf({ paths: { "/a": pathItem } });
const getOf = (operation: Record<string, unknown>) => pathOf({ get: { responses: {}, ...operation } });

describe("a document with a value of a wrong kind", () => {
  it.each([
    [pathOf({ get: null }), "an Operation Object, received null at #/paths/~1a/get"],
    [pathOf({ get: "x" }), "an Operation Object, received string at #/paths/~1a/get"],
    [pathOf({ parameters: {} }), "a list, received object at #/paths/~1a/parameters"],
    [getOf({ parameters: ["id"] }), "a Parameter Object, received string at #/paths/~1a/get/parameters/0"],
    [getOf({ operationId: 3 }), "a string, received number at #/paths/~1a/get/operationId"],
    [getOf({ requestBody: true }), "a Request Body Object, received boolean at #/paths/~1a/get/requestBody"],
    [getOf({ responses: { 200: null } }), "a Response Object, received null at #/paths/~1a/get/responses/200"],
    [documentOf({ webhooks: { a: null } }), "a Path Item Object, received null at #/webhooks/a"],
    [documentOf({ components: { headers: { a: null } } }), "a Header Object, received null at #/components/headers/a"],
  ])("openapiTS with %j names the place", async (document, text) => {
    const error = await generationFailure(document);

    expect(error).toMatchObject({ code: CODE, message: `Expected ${text}` });
    expect(error.cause).toBeInstanceOf(TypeError);
  });

  it("openapiTS with any value in any of these places succeeds or fails with a typed error", async () => {
    const value = fc.oneof(fc.constant(null), fc.jsonValue({ maxDepth: 2 }));
    const operationKey = fc.constantFrom("operationId", "parameters", "requestBody", "responses", "callbacks");
    const pathKey = fc.constantFrom("get", "query", "parameters", "additionalOperations", "servers");
    const componentKey = fc.constantFrom("responses", "parameters", "requestBodies", "headers", "pathItems");
    const document = fc.oneof(
      fc.tuple(operationKey, value).map(([key, wrong]) => getOf({ [key]: wrong })),
      fc.tuple(pathKey, value).map(([key, wrong]) => pathOf({ [key]: wrong })),
      fc.tuple(componentKey, value).map(([key, wrong]) => documentOf({ components: { [key]: { a: wrong } } })),
    );
    const options = fc.constantFrom({}, { excludeDeprecated: true, enumValues: true, pathParamsAsTypes: true });

    await fc.assert(
      fc.asyncProperty(document, options, async (source, flags) => {
        try {
          astToString(await openapiTS(source as never, { silent: true, ...flags }));
        } catch (error) {
          expect(isOpenAPITypesafeError(error), String((error as Error).stack)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("withInvalidObjectsReported", () => {
  it("withInvalidObjectsReported keeps a TypeError of a document without such a value", () => {
    const bug = new TypeError("a bug");

    expect(() =>
      withInvalidObjectsReported(documentOf({}), () => {
        throw bug;
      }),
    ).toThrow(bug);
  });

  it("withInvalidObjectsReported keeps an error that is no TypeError", () => {
    const failure = new Error("a callback failed");

    expect(() =>
      withInvalidObjectsReported(pathOf({ get: null }), () => {
        throw failure;
      }),
    ).toThrow(failure);
  });
});
