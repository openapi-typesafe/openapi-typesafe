import { describe, expect, it } from "vitest";
import { apiPathsEnum } from "../../src/application/transform/document/paths-enum.js";
import { type OperationEntry, pathItemOperations } from "../../src/domain/openapi/path-item-object.js";
import { FIX } from "../../src/domain/output-fixes.js";
import openapiTS, { astToString } from "../../src/index.js";
import { documentWith, generateCompiling } from "./defensive-helpers.js";

/**
 * Values that a document leaves out or gives in a form the generator does not read. What the
 * original typed has types, and the rest is a typed error with its place. Every field set to
 * `null` in turn is in test/print-parity/null-fields.test.ts.
 */

const RESPONSES = { 200: { description: "OK" } };
const text = { type: "string" };

async function generate(document: object, options = {}): Promise<string> {
  return astToString(await openapiTS(document as never, { silent: true, ...options }));
}

describe("a discriminator mapping that is no object", () => {
  const unionWith = (mapping: unknown) => {
    const discriminator = { propertyName: "kind", mapping };
    const member = { type: "object", properties: { kind: text } };
    const base = { type: "object", properties: { kind: text }, required: ["kind"] };
    return documentWith({
      A: member,
      Union: { oneOf: [{ $ref: "#/components/schemas/A" }], discriminator },
      Base: { ...base, discriminator },
      Child: { allOf: [{ $ref: "#/components/schemas/Base" }, { type: "object" }] },
    });
  };

  it.each([[3], [true], [""], [false], [[]]])(
    "openapiTS with the mapping %j reads the discriminator without one",
    async (mapping) => {
      for (const options of [{}, { enum: true, fix: ["all"] }]) {
        const output = await generate(unionWith(mapping), options);

        expect(output).toBe(await generate(unionWith(undefined), options));
      }
    },
  );
});

describe("a list with a hole, which only JavaScript has", () => {
  // biome-ignore lint/suspicious/noSparseArray: the hole is what the tests are about.
  const holed = (...[first, last]: unknown[]) => [first, , last];

  it.each([
    [{ enum: holed("a", "c") }, '"a" | unknown | "c"'],
    [{ oneOf: holed(text, { type: "number" }) }, "string | never | number"],
    [{ type: "array", prefixItems: holed(text, text) }, /\[\s*string,\s*never,\s*string\s*\]/],
  ])("openapiTS with %j reads it as a member without a value", async (schema, type) => {
    expect(await generate(documentWith({ S: schema }))).toMatch(type);
  });
});

describe("a list of variants that is no list", () => {
  it.each(["oneOf", "anyOf"])("openapiTS with a text as %s and a fix names the place", async (key) => {
    const schema = { type: "object", properties: { a: text }, [key]: "abc" };

    const run = generate(documentWith({ S: schema }), { fix: [FIX.ANYOF_ONEOF_REQUIRED] });

    await expect(run).rejects.toThrow(`Expected a list, received string at #/components/schemas/S/${key}`);
  });

  it("openapiTS with a text as the allOf of a property and a fix names the place", async () => {
    const schema = { type: "object", properties: { a: { allOf: "abc" } } };

    const run = generate(documentWith({ S: schema }), { fix: [FIX.READ_WRITE_REFS] });

    await expect(run).rejects.toThrow("Expected a list, received string at #/components/schemas/S/properties/a/allOf");
  });
});

describe("a parameter that leaves something out", () => {
  const operationWith = (...parameters: object[]) => ({ parameters, responses: RESPONSES });

  it("openapiTS with an empty content of a query string parameter types it as text", async () => {
    const parameter = { name: "q", in: "querystring", content: "" };
    const document = documentWith({}, { "/a": { get: operationWith(parameter) } });

    for (const options of [{}, { fix: [FIX.PARAMETER_HEADER_CONTENT] }]) {
      const output = await generate({ ...document, openapi: "3.2.0" }, options);

      expect(output).toContain("query?: string;");
    }
  });

  it.each([
    [null, '"null"'],
    [3, "3"],
    [undefined, "undefined"],
  ])("openapiTS with a $ref to a parameter named %j reads the key it is typed with", async (name, key) => {
    const target = { name, in: "path", required: true, schema: text };
    const ref = { $ref: "#/paths/~1a~1{id}/parameters/0" };
    const pathItem = { parameters: [target], get: operationWith(ref) };
    const options = { readWriteMarkers: true, generatePathParams: true };

    const output = await generateCompiling(documentWith({}, { "/a/{id}": pathItem }), options);

    expect(output).toContain(`["path"]["${name}"]`);
    expect(output).toMatch(new RegExp(`"?${key.replaceAll('"', "")}"?: string;`));
  });
});

describe("the metadata of an enum", () => {
  it.each([[[null]], [[[null]]], [[]], [null]])(
    "openapiTS with the member names %j names the members after the values",
    async (names) => {
      const schema = { ...text, enum: ["a"], "x-enum-varnames": names };

      const output = await generateCompiling(documentWith({ S: schema }), { enum: true });

      const plain = await generate(documentWith({ S: { ...text, enum: ["a"] } }), { enum: true });
      expect(output.includes("Value =") || output === plain).toBe(true);
    },
  );
});

describe("an operation without a value", () => {
  const post = { responses: RESPONSES } as OperationEntry;

  it("pathItemOperations lists only the operations with a value", () => {
    const operations = pathItemOperations({ get: null, post, additionalOperations: { COPY: null } });

    expect(operations).toEqual([{ method: "post", operation: post, segments: ["post"] }]);
  });

  it("apiPathsEnum names only the operations with a value", () => {
    const { metadata } = apiPathsEnum({ "/a": { get: null, post } });

    expect(metadata.map(({ name }) => name)).toEqual(["PostA"]);
  });
});
