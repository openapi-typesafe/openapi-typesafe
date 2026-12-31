import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createConfig } from "@redocly/openapi-core";
import { afterAll, describe, expect, it } from "vitest";
import openapiTS, { astToString } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * Keys that name `Object.prototype` members (`__proto__`, `constructor`, `prototype`) as schema,
 * property, path, parameter, operation and enum names (pre-beta test plan 10.6). A parser or a
 * map that treats them as prototype keys would drop a schema or break the output.
 */

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "prototype-keys-"));

afterAll(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

const PROTOTYPE_KEYS = ["__proto__", "constructor", "prototype"] as const;

const documentText = JSON.stringify({
  openapi: "3.1.0",
  info: { title: "prototype keys", version: "1" },
  paths: {
    "/__proto__/{constructor}": {
      parameters: [
        { name: "constructor", in: "path", required: true, schema: { type: "string" } },
        { name: "__proto__", in: "query", schema: { type: "string" } },
        { name: "prototype", in: "header", schema: { type: "string" } },
      ],
      get: {
        operationId: "constructor",
        responses: {
          200: {
            description: "ok",
            content: { "application/json": { schema: { $ref: "#/components/schemas/__proto__" } } },
          },
        },
      },
    },
    "/prototype": { post: { operationId: "__proto__", responses: { 204: { description: "none" } } } },
  },
  components: {
    schemas: {
      // A computed key makes an own property; `__proto__: value` would set the prototype.
      ["__proto__"]: {
        type: "object",
        required: ["__proto__"],
        properties: {
          ["__proto__"]: { type: "string" },
          constructor: { type: "string", enum: [...PROTOTYPE_KEYS] },
          prototype: { $ref: "#/components/schemas/prototype" },
        },
      },
      constructor: { type: "object", additionalProperties: { type: "string" } },
      prototype: { type: "string", enum: ["__proto__", "toString", "valueOf"] },
    },
  },
});

const FLAG_SETS = [
  {},
  { enum: true, rootTypes: true, makePathsEnum: true },
  { enumValues: true, rootTypes: true, rootTypesNoSchemaPrefix: true, immutable: true },
  { pathParamsAsTypes: true, alphabetize: true, dedupeEnums: true, enum: true },
];

describe("prototype keys", () => {
  it.each(FLAG_SETS)("every prototype key is kept and the output compiles with %j", async (flags) => {
    const output = astToString(await openapiTS(documentText, { ...flags, silent: true }));

    for (const key of PROTOTYPE_KEYS) {
      expect(output).toContain(`${key}: `);
    }
    expect(output).toMatch(/"\/__proto__\/\{constructor\}"|`\/__proto__\/\$\{string\}`/);
    expect(typeErrorsOf(output)).toEqual([]);
  });

  it("a YAML document keeps a __proto__ key as a schema", async () => {
    const yaml = [
      "openapi: 3.1.0",
      "info: { title: t, version: '1' }",
      "paths: {}",
      "components:",
      "  schemas:",
      "    __proto__: { type: object, properties: { polluted: { type: string } } }",
    ].join("\n");

    const output = astToString(await openapiTS(yaml, { silent: true }));

    expect(output).toMatch(/__proto__: \{\n\s+polluted\?: string;/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

/**
 * A map entry named `constructor` whose value has a string `name`: Redocly's own types found
 * `Object` for the key, and it took the value itself for a node type.
 */
const NAMED_CONSTRUCTOR_DOCUMENTS: readonly [string, Record<string, unknown>][] = [
  [
    "a security scheme",
    { paths: {}, components: { securitySchemes: { constructor: { type: "apiKey", in: "header", name: "x" } } } },
  ],
  [
    "a response header",
    {
      paths: {
        "/a": {
          get: {
            responses: {
              200: { description: "OK", headers: { constructor: { name: "x", schema: { type: "string" } } } },
            },
          },
        },
      },
    },
  ],
];

const textOf = (document: Record<string, unknown>) =>
  JSON.stringify({ openapi: "3.1.0", info: { title: "t", version: "1" }, ...document });

describe("prototype keys as map entries", () => {
  it.each(["__proto__", "prototype"])("a security scheme named %s generates", async (key) => {
    const scheme = { type: "apiKey", in: "header", name: "x" };

    const output = astToString(
      await openapiTS(textOf({ paths: {}, components: { securitySchemes: { [key]: scheme } } }), { silent: true }),
    );

    expect(typeErrorsOf(output)).toEqual([]);
  });

  it.each(NAMED_CONSTRUCTOR_DOCUMENTS)("%s named constructor with a `name` generates", async (_, document) => {
    const output = astToString(await openapiTS(textOf(document), { silent: true }));

    expect(typeErrorsOf(output)).toEqual([]);
  });
});

/** Every name an object inherits, as this runtime has them. */
const INHERITED_NAMES = Object.getOwnPropertyNames(Object.prototype);
/** A name no object inherits: what a key gives under this name, it must give under the others. */
const PLAIN_NAME = "plainName";
const VERSIONS = ["3.0.3", "3.1.0", "3.2.0"];
const B_REF = "#/components/schemas/B";

/** Schemas with a `$ref` under a key, by where the key is. */
const PLACES: Readonly<Record<string, (key: string) => Record<string, unknown>>> = {
  "a property": (key) => ({ A: { type: "object", properties: { [key]: { $ref: B_REF } } } }),
  "a self-referring property": (key) => ({
    A: { type: "object", required: [key], properties: { [key]: { $ref: "#/components/schemas/A" } } },
  }),
  "a ring of properties": (key) => ({
    A: { type: "object", properties: { [key]: { $ref: "#/components/schemas/C" } } },
    C: { type: "object", properties: { [key]: { type: "array", items: { $ref: "#/components/schemas/A" } } } },
  }),
  "a pattern": (key) => ({ A: { type: "object", patternProperties: { [key]: { $ref: B_REF } } } }),
  "a definition": (key) => ({
    A: {
      type: "object",
      $defs: { [key]: { $ref: B_REF } },
      properties: { a: { $ref: `#/components/schemas/A/$defs/${key}` } },
    },
  }),
  "a component name": (key) => ({
    A: { type: "object", properties: { a: { $ref: `#/components/schemas/${key}` } } },
    [key]: { type: "object", properties: { next: { $ref: `#/components/schemas/${key}` } } },
  }),
  "a mapping name": (key) => ({
    A: { oneOf: [{ $ref: B_REF }], discriminator: { propertyName: "b", mapping: { [key]: B_REF } } },
  }),
};

function schemasText(schemas: Record<string, unknown>, openapi = "3.1.0"): string {
  const all = { ...schemas, B: { type: "object", properties: { b: { type: "string" } } } };
  return textOf({ openapi, paths: {}, components: { schemas: all } });
}

const generate = async (source: string, options = {}) =>
  astToString(await openapiTS(source, { silent: true, ...options }));

/** OpenAPI 3.0 has no such fields, and Redocly has no type for them (SCHEMA_KEY_UNSUPPORTED). */
const PLACES_SINCE_3_1 = new Set(["a pattern", "a definition"]);

const PLACE_CASES = VERSIONS.flatMap((version) =>
  Object.keys(PLACES)
    .filter((place) => version !== "3.0.3" || !PLACES_SINCE_3_1.has(place))
    .map((place) => [place, version] as const),
);

describe("a $ref under a key named like a member of Object.prototype", () => {
  const members = JSON.stringify(Object.getOwnPropertyNames(Object.prototype));

  it.each(PLACE_CASES)("openapiTS reads %s in OpenAPI %s as under any other name", async (place, version) => {
    const schemasOf = PLACES[place] as (key: string) => Record<string, unknown>;
    const expected = await generate(schemasText(schemasOf(PLAIN_NAME), version));

    for (const name of INHERITED_NAMES) {
      const output = await generate(schemasText(schemasOf(name), version));

      expect(output).toBe(expected.replaceAll(PLAIN_NAME, name));
      expect(typeErrorsOf(output)).toEqual([]);
    }
    expect(JSON.stringify(Object.getOwnPropertyNames(Object.prototype))).toBe(members);
  });

  // The text of a `$ref` in these values is data; openapi-typescript gives types here.
  it.each(["example", "x-meta", "unknownKeyword"])(
    "openapiTS gives types when %s holds a $ref to a missing schema with such a name",
    async (holder) => {
      const plain = { A: { type: "object", properties: { a: { type: "string" } } } };
      for (const name of INHERITED_NAMES) {
        const data = { a: { $ref: `#/components/schemas/${name}` } };

        const output = await generate(schemasText({ A: { ...plain.A, [holder]: data } }));

        expect(output).toContain("a?: string;");
        expect(typeErrorsOf(output)).toEqual([]);
      }
    },
  );

  it("openapiTS with a mapping to a missing __proto__ leaves Object.prototype unchanged", async () => {
    const mapping = { x: "#/components/schemas/__proto__" };
    const discriminator = { propertyName: "kind", mapping };
    const schemas = { A: { oneOf: [{ $ref: B_REF }], discriminator } };

    await generate(schemasText(schemas), { enum: true }).catch((error: unknown) => {
      expect(error).toBeInstanceOf(Error);
    });

    expect(JSON.stringify(Object.getOwnPropertyNames(Object.prototype))).toBe(members);
  });

  it("openapiTS with --enum reuses the enum of the schema a $ref names", async () => {
    const enumeration = { type: "string", enum: ["a"] };
    const schemas = {
      A: { type: "object", properties: { constructor: { $ref: "#/components/schemas/E" } } },
      E: enumeration,
    };

    const output = await generate(schemasText(schemas), { enum: true });

    expect(output.match(/export enum/g)).toHaveLength(1);
    expect(output).toContain('constructor?: components["schemas"]["E"];');
  });

  it.each(INHERITED_NAMES)("openapiTS reads a $ref into another file under and to %s", async (name) => {
    const file = pathToFileURL(path.join(directory, `${name}.json`));
    const other = {
      X: { type: "object", properties: { [name]: { $ref: "#/Y" } } },
      Y: { type: "object", required: ["y"], properties: { y: { type: "string" } } },
      [name]: { type: "object", required: ["own"], properties: { own: { type: "boolean" } } },
    };
    fs.writeFileSync(file, JSON.stringify(other));
    const refs = { [name]: { $ref: `${file}#/X` }, target: { $ref: `${file}#/${name}` } };

    const output = await generate(
      schemasText({ A: { type: "object", required: Object.keys(refs), properties: refs } }),
    );

    const uses = `declare const a: components["schemas"]["A"];
      export const text: string | undefined = a[${JSON.stringify(name)}][${JSON.stringify(name)}]?.y;
      export const flag: boolean = a.target.own;`;
    expect(typeErrorsOf(`${output}\n${uses}`)).toEqual([]);
  });

  it("openapiTS with a plugin's types and rules still uses them", async () => {
    const visited: string[] = [];
    const extended: string[] = [];
    const redocly = await createConfig(
      { rules: { "own/seen": "error" }, plugins: [seenPlugin(visited, extended)] },
      { extends: ["minimal"] },
    );
    const schemas = {
      A: { type: "object", properties: { constructor: { type: "string" }, valueOf: { type: "string" } } },
    };

    await generate(schemasText(schemas), { redocly });

    expect(extended.length).toBeGreaterThan(0);
    expect(visited).toEqual(expect.arrayContaining(["constructor", "valueOf", "A"]));
  });
});

/** A plugin that adds a type and a rule, and records what Redocly gives them. */
function seenPlugin(visited: string[], extended: string[]) {
  return {
    id: "own",
    rules: {
      oas3: {
        seen: () => ({
          Schema: (_schema: unknown, { key }: { key: string | number }) => {
            visited.push(String(key));
          },
        }),
      },
    },
    typeExtension: {
      oas3: (types: Record<string, unknown>, version: string) => {
        extended.push(version);
        return { ...types, OwnNode: { properties: { own: () => ({ name: "OwnInner", properties: {} }) } } };
      },
    },
  };
}
