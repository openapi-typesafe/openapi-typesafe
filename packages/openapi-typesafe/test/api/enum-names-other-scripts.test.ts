import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/** `--enum` in documents whose schema and property names have no Latin letters. */

const enumOf = (...values: string[]) => ({ type: "string", enum: values });

const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: {},
  components: {
    schemas: {
      状態: enumOf("新規", "完了"),
      注文: { type: "object", properties: { 種類: enumOf("a", "b"), "🐱": enumOf("x") } },
      "статус заказа": enumOf("новый"),
      "🐶": enumOf("y"),
      U1F436: enumOf("z"),
    },
  },
} as unknown as OpenAPI3;

async function generate(options: OpenAPITSOptions): Promise<string> {
  const output = astToString(await openapiTS(DOCUMENT, { silent: true, enum: true, ...options }));
  expect(typeErrorsOf(output)).toEqual([]);
  return output;
}

function enumNamesOf(output: string): string[] {
  return [...output.matchAll(/^export enum (\S+)/gm)].map(([, name]) => name as string);
}

describe("--enum with names without Latin letters", () => {
  it("openapiTS declares each enum by its own name", async () => {
    const names = enumNamesOf(await generate({}));

    expect(names).toEqual(expect.arrayContaining(["状態", "注文種類", "注文", "СтатусЗаказа", "U1F436"]));
    expect(new Set(names).size).toBe(6);
  });

  it.each([
    [{ enumValues: true }],
    [{ dedupeEnums: true }],
    [{ dedupeEnums: true, fix: ["dedupe-enum-names"] }],
    [{ rootTypes: true, rootTypesNoSchemaPrefix: true, enumValues: true }],
  ] as [OpenAPITSOptions][])("openapiTS with %j compiles", async (options) => {
    expect(enumNamesOf(await generate(options))).toContain("状態");
  });
});
