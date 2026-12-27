import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type GeneratorOptions, type OpenAPI3 } from "../../src/index.js";

/**
 * `--enum --dedupe-enums` names a shared enum by the first schema that declares its values, also
 * when an `allOf` item that narrows an inherited enum asks for its base's enum first (ADR-021).
 */

const enumOf = (values: string[]) => ({ type: "string", enum: values });
const objectOf = (properties: Record<string, unknown>) => ({ type: "object", properties });

/** `Cat` comes first and asks for `Pet`'s enum; `Kind` is the first schema that declares it. */
const SCHEMAS: Record<string, unknown> = {
  Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }, objectOf({ mode: enumOf(["a"]) })] },
  Kind: enumOf(["a", "b"]),
  Pet: objectOf({ mode: enumOf(["a", "b"]) }),
};
const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: {},
  components: { schemas: SCHEMAS },
} as OpenAPI3;

async function outputOf(options: GeneratorOptions, document = DOCUMENT): Promise<string> {
  const ports = await defaultGeneratorPorts(options);
  const { schema, ctx } = await createDocumentRun(document, options, ports);
  return astToString(transformSchema(schema, ctx));
}

describe("--enum --dedupe-enums with an allOf item that narrows an inherited enum", () => {
  it.each([
    ["the defaults", {}],
    ["--enum-values", { enumValues: true }],
  ])("openapiTS names the shared enum by its first declaring schema with %s", async (_, extra) => {
    const output = await outputOf({ silent: true, enum: true, dedupeEnums: true, ...extra });

    expect(output).toContain('export enum Kind {\n    a = "a",\n    b = "b"\n}');
    expect(output).toMatch(/mode\?: Kind\.a;/);
    expect(output).not.toContain("PetMode");
  });
});

/** openai.com: `{ type: "message" }` next to a `oneOf` of messages whose `type` lists it too. */
const MESSAGE = {
  type: "object",
  properties: { type: enumOf(["message"]) },
  oneOf: [{ $ref: "#/components/schemas/User" }, { $ref: "#/components/schemas/Assistant" }],
};
const MESSAGES = {
  ...DOCUMENT,
  components: {
    schemas: {
      User: objectOf({ type: enumOf(["message"]) }),
      Assistant: objectOf({ type: enumOf(["message"]) }),
      Message: MESSAGE,
      Either: objectOf({ of: { oneOf: [enumOf(["x"]), enumOf(["x"])] } }),
    },
  },
} as OpenAPI3;

describe("--enum --dedupe-enums with values typed by the enums of several variants", () => {
  it("openapiTS prints an enum that the variants share once", async () => {
    const output = await outputOf({ silent: true, enum: true, dedupeEnums: true }, MESSAGES);

    expect(output).toContain("type?: UserType;\n        } & (components");
    expect(output).not.toContain("UserType | UserType");
  });

  it("openapiTS prints a union of the document as it is written, like the original", async () => {
    const output = await outputOf({ silent: true, enum: true, dedupeEnums: true }, MESSAGES);

    expect(output).toMatch(/of\?: (\w+) \| \1;/);
  });

  it("openapiTS keeps the enum of each variant without --dedupe-enums", async () => {
    const output = await outputOf({ silent: true, enum: true }, MESSAGES);

    expect(output).toContain("type?: UserType | AssistantType;");
  });
});

/**
 * Every pair of variants that list some of the values of `Pet.mode`, as a union under an `allOf`
 * with `Pet`: `Pet`'s enum types both variants, and the generator reads it once per union.
 */
const VALUES = ["a", "b", "c"];
const VALUE_LISTS = [["a"], ["b"], ["c"], ["a", "b"], ["a", "c"], ["b", "c"], VALUES];
const PAIRS = ["oneOf", "anyOf"].flatMap((keyword) =>
  VALUE_LISTS.flatMap((left) =>
    VALUE_LISTS.map((right) => ({
      name: `${keyword}_${left.join("")}_${right.join("")}`,
      values: [...new Set([...left, ...right])],
      schema: {
        allOf: [{ $ref: "#/components/schemas/Pet" }, objectOf({ mode: { [keyword]: [enumOf(left), enumOf(right)] } })],
      },
    })),
  ),
);
const PAIR_SCHEMAS: Record<string, unknown> = {
  Pet: objectOf({ mode: enumOf(VALUES) }),
  ...Object.fromEntries(PAIRS.map(({ name, schema }) => [name, schema])),
};
const PAIRED = { ...DOCUMENT, components: { schemas: PAIR_SCHEMAS } } as OpenAPI3;

/** The base's enum for `values`: whole where they are all its values, else their members. */
const modeOf = (values: readonly string[]) =>
  values.length === VALUES.length ? "PetMode" : values.map((value) => `PetMode.${value}`).join(" | ");

describe("--enum with union variants typed by the enum of an allOf base", () => {
  for (const dedupeEnums of [false, true]) {
    it(`openapiTS reads the base's enum once per union, dedupeEnums ${dedupeEnums}`, async () => {
      const output = await outputOf({ silent: true, enum: true, dedupeEnums }, PAIRED);

      const printed = PAIRS.map(({ name }) => {
        const schema = output.slice(output.indexOf(`        ${name}: components`));
        return [name, /mode\?: (.+);/.exec(schema)?.[1]];
      });
      expect(printed).toEqual(PAIRS.map(({ name, values }) => [name, modeOf(values)]));
    });
  }
});
