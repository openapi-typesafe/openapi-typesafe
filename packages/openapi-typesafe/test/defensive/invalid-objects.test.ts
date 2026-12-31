import { createConfig } from "@redocly/openapi-core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import openapiTS, { astToString, isOpenAPITypesafeError } from "../../src/index.js";
import { generationFailure } from "./defensive-helpers.js";

/**
 * A value of a wrong kind that the lint lets through (`operationId: 3`) is an error of the
 * document with its place, not a `TypeError` that the CLI reports as a bug. The place is the value
 * the run failed on; the generator reads past many others, and they are never named.
 */

const CODE = "SCHEMA_OBJECT_INVALID";
const OPERATION = "#/paths/~1a/get";
const SCHEMA = "#/components/schemas/S";
const RESPONSE = { description: "ok" };

function documentOf(parts: Record<string, unknown>): Record<string, unknown> {
  return { openapi: "3.1.0", info: { title: "a", version: "1" }, paths: {}, ...parts };
}

const pathOf = (pathItem: unknown) => documentOf({ paths: { "/a": pathItem } });
const getOf = (operation: Record<string, unknown>) => pathOf({ get: { responses: {}, ...operation } });
const componentsOf = (components: unknown) => documentOf({ components });
const schemaOf = (schema: unknown) => componentsOf({ schemas: { S: schema } });
const contentOf = (content: unknown) => getOf({ responses: { 200: { ...RESPONSE, content } } });
const callbackOf = (operation: unknown) => getOf({ callbacks: { c: { "{$url}": { post: operation } } } });

async function generate(document: unknown, options = {}): Promise<string> {
  return astToString(await openapiTS(document as never, { silent: true, ...options }));
}

describe("a document with a value of a wrong kind", () => {
  it.each([
    [pathOf({ get: "x" }), `an Operation Object, received string at ${OPERATION}`],
    [pathOf({ parameters: {} }), "a list, received object at #/paths/~1a/parameters"],
    [getOf({ parameters: ["id"] }), `a Parameter Object, received string at ${OPERATION}/parameters/0`],
    [getOf({ operationId: 3 }), `a string, received number at ${OPERATION}/operationId`],
    [getOf({ requestBody: true }), `a Request Body Object, received boolean at ${OPERATION}/requestBody`],
    [getOf({ responses: { 200: null } }), `a Response Object, received null at ${OPERATION}/responses/200`],
    [getOf({ responses: { 200: { $ref: 3 } } }), `a string, received number at ${OPERATION}/responses/200/$ref`],
    [contentOf({ "a/b": null }), `a Media Type Object, received null at ${OPERATION}/responses/200/content/a~1b`],
    [
      contentOf({ "a/b": { schema: [] } }),
      `SchemaObject, received Array at ${OPERATION}/responses/200/content/a~1b/schema`,
    ],
    [documentOf({ webhooks: { a: null } }), "a Path Item Object, received null at #/webhooks/a"],
    [componentsOf({ headers: { a: null } }), "a Header Object, received null at #/components/headers/a"],
    [componentsOf({ schemas: { a: 3 } }), "SchemaObject, received number at #/components/schemas/a"],
    [componentsOf({ schemas: "text" }), "a map, received string at #/components/schemas"],
    [schemaOf({ allOf: 3 }), `a list, received number at ${SCHEMA}/allOf`],
    [schemaOf({ allOf: [true] }), `SchemaObject, received boolean at ${SCHEMA}/allOf/0`],
    [schemaOf({ anyOf: ["a"] }), `SchemaObject, received string at ${SCHEMA}/anyOf/0`],
    [schemaOf({ $ref: 3 }), `a string, received number at ${SCHEMA}/$ref`],
    [
      schemaOf({ allOf: [{ properties: { b: { oneOf: 3 } } }] }),
      `a list, received number at ${SCHEMA}/allOf/0/properties/b/oneOf`,
    ],
    [
      schemaOf({ allOf: [{ additionalProperties: ["a"] }] }),
      `SchemaObject, received Array at ${SCHEMA}/allOf/0/additionalProperties`,
    ],
    [
      schemaOf({ type: ["object", "null"], patternProperties: { a: 3 } }),
      `SchemaObject, received number at ${SCHEMA}/patternProperties/a`,
    ],
    [schemaOf({ type: "array", items: "string" }), `SchemaObject, received string at ${SCHEMA}/items`],
    [
      schemaOf({ properties: { a: true }, additionalProperties: null }),
      `SchemaObject, received null at ${SCHEMA}/additionalProperties`,
    ],
  ])("openapiTS with %j names the place it failed on", async (document, text) => {
    const error = await generationFailure(document);

    expect(error).toMatchObject({ code: CODE, message: `Expected ${text}` });
    expect(error.details).toMatchObject({ path: text.split(" at ")[1] });
  });

  it("openapiTS with a property without a value names the schema and the property", async () => {
    const error = await generationFailure(schemaOf({ allOf: [{ type: "object", properties: { a: null } }] }));

    expect(error).toMatchObject({
      code: "SCHEMA_PROPERTY_INVALID",
      message: `${SCHEMA}/allOf/0: invalid property a. Expected Schema Object or boolean, got null`,
    });
  });

  it.each([
    [{ "x-note": "text", "/a": { get: 3 } }, OPERATION],
    [{ "/a": { parameters: null, get: { responses: { "x-note": {}, 200: null } } } }, `${OPERATION}/responses/200`],
    [{ "/b": { get: null }, "/a": { get: 3 } }, OPERATION],
  ])("openapiTS with %j does not name a value it reads past", async (paths, place) => {
    const error = await generationFailure(documentOf({ paths }));

    expect(error.details).toMatchObject({ path: place });
  });

  it("openapiTS with a discriminator scan that cannot read an item names the item", async () => {
    const union = { oneOf: [null], discriminator: { propertyName: "kind" } };

    const error = await generationFailure(schemaOf(union));

    expect(error.message).toBe(`Expected SchemaObject, received null at ${SCHEMA}/oneOf/0`);
  });

  it.each([
    [{ a: 3 }, "a string, received number", "/a"],
    [null, "a map, received null", ""],
  ])("openapiTS with the mapping %j, which Redocly cannot read, names the value", async (mapping, text, key) => {
    const error = await generationFailure(
      schemaOf({ type: "object", discriminator: { propertyName: "kind", mapping } }),
    );

    expect(error.message).toBe(`Expected ${text} at ${SCHEMA}/discriminator/mapping${key}`);
  });

  it("openapiTS with a $ref through a place without a value names that place", async () => {
    const document = { ...contentOf({ "a/b": { schema: { $ref: SCHEMA } } }), components: null };

    const error = await generationFailure(document);

    expect(error.message).toBe("Expected an object, received null at #/components");
  });
});

describe("an error of a callback", () => {
  const broken = () => (undefined as unknown as { field: string }).field;

  it.each(["transform", "postTransform", "transformProperty"])(
    "openapiTS with a %s that throws a TypeError passes the error on unchanged",
    async (callback) => {
      const document = {
        ...schemaOf({ type: "object", properties: { a: { type: "string" } } }),
        paths: { "x-note": "text", "/a": { parameters: null } },
      };

      const result = generate(document, { irCallbacks: true, [callback]: broken });

      await expect(result).rejects.toBeInstanceOf(TypeError);
      await expect(result).rejects.toThrow("Cannot read properties of undefined (reading 'field')");
    },
  );
});

/** Such a document, whose only path is in a file of its own. */
const fixture = (folder: string) => new URL(`../fixtures/${folder}/openapi.yaml`, import.meta.url);

describe("a value of a wrong kind in a file of its own", () => {
  it("openapiTS names the place its $refs lead to", async () => {
    const error = await generationFailure(fixture("wrong-kind-file"));

    expect(error.message).toBe("Expected a string, received number at #/paths/~1a/get/responses/200/$ref");
  });

  it("openapiTS that fails before the files are joined names the file", async () => {
    const error = await generationFailure(fixture("wrong-mapping-file"));

    const place = "#/get/responses/200/content/a~1b/schema/discriminator/mapping/cat";
    expect(error.message).toMatch(`Expected a string, received number at ${place} in `);
    expect(error.details).toMatchObject({ path: place, source: expect.stringMatching(/path\.yaml$/) });
  });
});

/** An operation without a value is no operation: openapi-typescript 7.13 gives these types. */
describe("an operation without a value", () => {
  const post = { responses: { 200: RESPONSE } };

  it("openapiTS types the method as missing, as without the key", async () => {
    const options = { makePathsEnum: true, pathParamsAsTypes: true, excludeDeprecated: true };

    const withNull = await generate(pathOf({ get: null, post }), options);

    expect(withNull).toBe(await generate(pathOf({ post }), options));
    expect(withNull).toContain("trace?: never;");
  });

  it.each([
    [documentOf({ webhooks: { a: { get: null, post } } })],
    [componentsOf({ pathItems: { a: { get: null, post } } })],
    [callbackOf(null)],
    [{ ...pathOf({ additionalOperations: { COPY: null }, post }), openapi: "3.2.0" }],
  ])("openapiTS with %j gives types", async (document) => {
    await expect(generate(document, { makePathsEnum: true })).resolves.toContain("trace?: never;");
  });

  it("openapiTS with a path item in a file of its own gives types", async () => {
    const text = await generate(fixture("empty-operation-file"));

    expect(text).toContain("get?: never;");
    expect(text).toContain("post: {");
  });

  it("openapiTS still reports an empty operation to a user who turns on Redocly's struct rule", async () => {
    const redocly = await createConfig({ rules: { struct: "error" } });

    await expect(generate(pathOf({ get: null }), { redocly })).rejects.toMatchObject({
      code: "SCHEMA_INVALID",
    });
  });

  it("openapiTS with a path without a value and --make-paths-enum gives types", async () => {
    await expect(generate(pathOf(null), { makePathsEnum: true })).resolves.toContain("ApiPaths");
  });
});

describe("a value the original reads past", () => {
  it.each([
    [contentOf("text")],
    [contentOf({ "a/b": 3 })],
    [getOf({ parameters: null })],
    [getOf({ parameters: "" })],
    [schemaOf({ allOf: "" })],
    [schemaOf({ type: "object", oneOf: false })],
    [schemaOf({ type: "object", properties: { a: { type: "string" } }, $defs: null })],
    [schemaOf({ const: "a", allOf: 3 })],
    [componentsOf({ responses: { R: 3 }, requestBodies: "text" })],
  ])("openapiTS with %j gives types", async (document) => {
    await expect(generate(document)).resolves.toContain("export interface components");
  });

  it("openapiTS with --alphabetize sorts a parameter whose name is a number by its text", async () => {
    const parameter = (name: unknown) => ({ name, in: "query", schema: { type: "string" } });

    const text = await generate(getOf({ parameters: [parameter("b"), parameter(3)] }), { alphabetize: true });

    expect(text).toMatch(/3\?: string;\s*b\?: string;/);
  });

  it("openapiTS with --enum reads a member name or comment that is no text as its text", async () => {
    const schema = {
      type: "string",
      enum: ["a", "b"],
      "x-enum-varnames": [404, true],
      "x-enum-descriptions": [1, false],
    };

    const text = await generate(schemaOf(schema), { enum: true });

    expect(text).toContain('    // 1\n    Value404 = "a",\n    // false\n    true = "b"');
  });

  it("openapiTS with --enum and a member name that is an object names the place", async () => {
    const document = schemaOf({ type: "string", enum: ["a"], "x-enum-varnames": [{ name: "A" }] });

    await expect(generate(document, { enum: true })).rejects.toThrow(
      `Expected a string, received object at ${SCHEMA}/x-enum-varnames/0`,
    );
  });
});

describe("any value in any place", () => {
  it("openapiTS succeeds or fails with a typed error that names the value or a part of it", async () => {
    const value = fc.oneof(fc.constant(null), fc.jsonValue({ maxDepth: 2 }));
    const places: readonly (readonly [string, (wrong: unknown) => unknown])[] = [
      ...["operationId", "parameters", "requestBody", "responses", "callbacks"].map(
        (key) => [`${OPERATION}/${key}`, (wrong: unknown) => getOf({ [key]: wrong })] as const,
      ),
      ...["get", "query", "parameters", "additionalOperations", "servers"].map(
        (key) => [`#/paths/~1a/${key}`, (wrong: unknown) => pathOf({ [key]: wrong })] as const,
      ),
      ...["schemas", "responses", "parameters", "requestBodies", "headers", "pathItems"].map(
        (key) => [`#/components/${key}/a`, (wrong: unknown) => componentsOf({ [key]: { a: wrong } })] as const,
      ),
      ...[
        "allOf",
        "anyOf",
        "oneOf",
        "items",
        "prefixItems",
        "additionalProperties",
        "patternProperties",
        "$defs",
        "enum",
        "$ref",
      ].map((key) => [`${SCHEMA}/${key}`, (wrong: unknown) => schemaOf({ [key]: wrong })] as const),
    ];
    const options = fc.constantFrom(
      {},
      { excludeDeprecated: true, enumValues: true, pathParamsAsTypes: true },
      { enum: true, alphabetize: true },
    );

    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...places), value, options, async ([place, documentWith], wrong, flags) => {
        try {
          await generate(documentWith(wrong), flags);
        } catch (error) {
          expect(isOpenAPITypesafeError(error), String((error as Error).stack)).toBe(true);
          const { code, details } = error as { code: string; details: { path?: string } };
          if (code === CODE) {
            expect(details.path?.startsWith(place), `${details.path} is not at ${place}`).toBe(true);
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});
