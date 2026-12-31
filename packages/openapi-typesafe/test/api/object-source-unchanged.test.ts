import { describe, expect, it } from "vitest";
import openapiTS, { astToString } from "../../src/index.js";

/**
 * A document passed as an object is only read: a dev server or a watch script calls `openapiTS`
 * with one object again and again. openapi-typescript 7.13 wrote discriminator values, bundled
 * `$ref`s and `components` into it, so the second call gave other types.
 */

type Json = Record<string, unknown>;

const schemaRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function petDocument(): Json {
  const petContent = { "application/json": { schema: schemaRef("Pet") } };
  return {
    openapi: "3.1.0",
    info: { title: "a", version: "1" },
    paths: { "/p": { get: { responses: { 200: { description: "ok", content: petContent } } } } },
    components: {
      schemas: {
        Pet: {
          type: "object",
          required: ["kind"],
          discriminator: { propertyName: "kind", mapping: { cat: "Cat", dog: schemaRef("Dog").$ref } },
          properties: { kind: { type: "string" } },
          oneOf: [schemaRef("Cat"), schemaRef("Dog")],
        },
        Cat: { allOf: [schemaRef("Base"), { type: "object", properties: { meows: { type: "boolean" } } }] },
        Dog: { type: "object", properties: { kind: { type: "string" }, size: { enum: ["s", "l"] } } },
        Base: {
          type: "object",
          discriminator: { propertyName: "type" },
          properties: { type: { type: "string" }, old: { type: "string", deprecated: true } },
        },
      },
    },
  };
}

/** Schemas in a file of their own, which the bundle joins into the document. */
function documentWithFiles(): Json {
  const file = new URL("../fixtures/empty-operation-file/path.yaml", import.meta.url).href;
  return { openapi: "3.1.0", info: { title: "a", version: "1" }, paths: { "/a": { $ref: file } } };
}

function deepFrozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFrozen);
    Object.freeze(value);
  }
  return value;
}

const OPTION_SETS = [
  {},
  { enum: true, enumValues: true },
  { excludeDeprecated: true },
  { rootTypes: true },
  { fix: ["all"], enum: true, rootTypes: true },
];

const generate = async (document: Json, options: object) =>
  astToString(await openapiTS(document as never, { silent: true, ...options }));

describe.each([
  ["discriminators", petDocument],
  ["$refs into files", documentWithFiles],
])("openapiTS of an object with %s", (_name, makeDocument) => {
  it.each(OPTION_SETS)("openapiTS with %j does not change it, and a second call gives the same", async (options) => {
    const document = makeDocument();

    const first = await generate(document, options);
    const second = await generate(document, options);

    expect(document).toStrictEqual(makeDocument());
    expect(second).toBe(first);
  });

  it.each(OPTION_SETS)("openapiTS with %j reads a frozen object", async (options) => {
    const text = await generate(deepFrozen(makeDocument()), options);

    expect(text).toBe(await generate(makeDocument(), options));
  });
});

describe("openapiTS of an object in a callback", () => {
  it("openapiTS gives callbacks the values of the object, and keeps their changes out of it", async () => {
    const stamp = new Map([["at", 0]]);
    const format = () => "text";
    const document = petDocument();
    const schemas = (document.components as { schemas: Json }).schemas;
    schemas.Marked = { type: "string", "x-stamp": stamp, "x-format": format };
    const seen: Json[] = [];

    await generate(document, {
      transform: (schema: Json) => {
        if ("x-stamp" in schema) {
          seen.push({ ...schema });
          schema["x-seen"] = true;
        }
      },
    });

    expect(seen[0]?.["x-stamp"]).toBe(stamp);
    expect(seen[0]?.["x-format"]).toBe(format);
    expect(Object.keys(schemas.Marked as Json)).toEqual(["type", "x-stamp", "x-format"]);
  });
});
