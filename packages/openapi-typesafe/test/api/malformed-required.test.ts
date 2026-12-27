import { describe, expect, it } from "vitest";
import { requiredKeysOf } from "../../src/application/transform/schema/required-keys.js";
import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";

/**
 * A `required` that is not an array is ignored as if it were absent: a string is not read as its
 * characters or searched for a key (`"xab"` once required `a` and `b`), and `true`, a number or an
 * object does not fail with a raw `TypeError`. A list keeps its string entries and drops the
 * others, so `[1, "a"]` requires `a`. Each case puts the value where one reader of `required` reads
 * it.
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const AB = { a: { type: "string" }, b: { type: "string" } };
const object = (properties: Record<string, unknown>) => ({ type: "object", properties });

/** A document and options, with `required` set or left out at one schema of it. */
interface RequiredCase {
  readonly options?: OpenAPITSOptions;
  readonly schemas: (required: Record<string, unknown>) => Record<string, unknown>;
}

const CASES: Readonly<Record<string, RequiredCase>> = {
  "an object's properties": { schemas: (required) => ({ Plain: { ...object(AB), ...required } }) },
  "an inline allOf item": { schemas: (required) => ({ Composed: { allOf: [{ ...object(AB), ...required }] } }) },
  "a schema that declares an inherited discriminator property": {
    schemas: (required) => ({
      Base: { ...object({ a: { type: "string" } }), required: ["a"], discriminator: { propertyName: "a" } },
      Child: {
        allOf: [ref("Base")],
        ...object({ a: { type: "string", enum: ["Child"] }, b: { type: "string" } }),
        ...required,
      },
    }),
  },
  // The member declares the discriminator in an inline item, so no patch replaces its `required`.
  "the target of a discriminator member under discriminator-member-required": {
    options: { fix: ["discriminator-member-required", "discriminator-values"] },
    schemas: (required) => ({
      Props: { ...object(AB), allOf: [object({ kind: { type: "string", enum: ["cat"] } })], ...required },
      Cat: { type: "object", required: ["a"], allOf: [ref("Props")] },
      Pet: { oneOf: [ref("Props")], discriminator: { propertyName: "kind", mapping: { cat: ref("Props").$ref } } },
    }),
  },
  "a parent of $ref items": {
    schemas: (required) => ({ Plain: object(AB), Outer: { allOf: [ref("Plain"), object(AB)], ...required } }),
  },
  "a discriminated union that its members allOf": {
    schemas: (required) => ({
      Animal: {
        ...object({ type: { type: "string" }, ...AB }),
        discriminator: { propertyName: "type", mapping: { CAT: ref("Cat").$ref } },
        oneOf: [ref("Cat")],
        ...required,
      },
      Cat: { type: "object", allOf: [ref("Animal"), object({ age: { type: "integer" } })] },
    }),
  },
  "a presence-only allOf member under allof-required": {
    options: { fix: ["allof-required"] },
    schemas: (required) => ({ Composed: { allOf: [object(AB), { ...required }] } }),
  },
  // The `$ref` target has a property `1`, which a dropped entry `1` must not make required.
  "a presence-only allOf member next to a $ref under allof-required": {
    options: { fix: ["allof-required"] },
    schemas: (required) => ({
      Numbered: object({ 1: { type: "string" }, ...AB }),
      Composed: { allOf: [ref("Numbered"), { ...required }] },
    }),
  },
  "a required-only variant under anyof-oneof-required": {
    options: { fix: ["anyof-oneof-required"] },
    schemas: (required) => ({ Union: { ...object(AB), oneOf: [{ ...required }, { required: ["b"] }] } }),
  },
  "the owner of a defaulted property under --default-non-nullable": {
    options: { defaultNonNullable: true },
    schemas: (required) => ({
      Page: { ...object({ a: { type: "integer", default: 1 }, b: { type: "string" } }), ...required },
      PageA: { $ref: "#/components/schemas/Page/properties/a" },
      PageB: { $ref: "#/components/schemas/Page/properties/b" },
    }),
  },
  "a mapped member that the discriminator scan patches": {
    schemas: (required) => ({
      Pet: { oneOf: [ref("Cat")], discriminator: { propertyName: "kind", mapping: { cat: ref("Cat").$ref } } },
      Cat: { ...object(AB), ...required },
    }),
  },
  "a member's declared discriminator value under discriminator-values": {
    options: { fix: ["discriminator-values"] },
    schemas: (required) => ({
      Pet: { oneOf: [ref("Cat")], discriminator: { propertyName: "a", mapping: { cat: ref("Cat").$ref } } },
      Cat: {
        allOf: [
          object({ c: { type: "string" } }),
          { ...object({ a: { type: "string", enum: ["cat"] }, b: { type: "string" } }), ...required },
        ],
      },
    }),
  },
};

/** Not arrays: a text naming the properties, `true`, a number, an object, `null`. */
const NOT_ARRAYS: readonly unknown[] = ["xab", true, 5, { a: 1 }, null];

/** Lists with entries that are not strings, each with the list of its string entries. */
const MIXED_LISTS: readonly (readonly [unknown[], string[]])[] = [
  [[1, "a", { b: 1 }], ["a"]],
  [[5, null], []],
];

async function generate({ schemas, options }: RequiredCase, required: Record<string, unknown>): Promise<string> {
  const document = {
    openapi: "3.1.0",
    info: { title: "t", version: "1" },
    paths: {},
    components: { schemas: structuredClone(schemas(required)) },
  };
  return astToString(await openapiTS(document as unknown as OpenAPI3, { silent: true, ...options }));
}

const RUNS = Object.keys(CASES).flatMap((name) => NOT_ARRAYS.map((value) => [name, value] as const));
const MIXED_RUNS = Object.keys(CASES).flatMap((name) =>
  MIXED_LISTS.map(([list, strings]) => [name, list, strings] as const),
);

describe("malformed required", () => {
  it.for(RUNS)("openapiTS with %s writes the types of no required for required %j", async ([name, value]) => {
    const testCase = CASES[name] as RequiredCase;

    const output = await generate(testCase, { required: value });

    expect(output).toBe(await generate(testCase, {}));
  });

  it.for(MIXED_RUNS)(
    "openapiTS with %s writes the types of the string entries for required %j",
    async ([name, list, strings]) => {
      const testCase = CASES[name] as RequiredCase;

      const output = await generate(testCase, { required: list });

      expect(output).toBe(await generate(testCase, { required: strings }));
    },
  );

  it.for(Object.keys(CASES))("openapiTS with %s reads a list of strings", async (name) => {
    const testCase = CASES[name] as RequiredCase;

    const output = await generate(testCase, { required: ["a", "b"] });

    expect(output).not.toBe(await generate(testCase, {}));
  });

  it("requiredKeysOf of an array keeps its strings and of anything else is undefined", () => {
    expect(requiredKeysOf({ required: ["a", "b"] })).toEqual(["a", "b"]);
    expect(requiredKeysOf({ required: ["a", 1, "b"] })).toEqual(["a", "b"]);
    expect(requiredKeysOf({ required: "ab" })).toBeUndefined();
    expect(requiredKeysOf({})).toBeUndefined();
  });
});
