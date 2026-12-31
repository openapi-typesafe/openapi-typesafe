import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/** Schemas of many members, through the real entry point: an object, an enum and an `allOf`. */

type Schema = Record<string, unknown>;

/** Whether the object requires every property (`required`) or none (`optional`). */
export type Requirement = "required" | "optional";

/** An object of `size` string properties, all of them required or none. */
export function wideObject(size: number, requirement: Requirement): Record<string, unknown> {
  const names = Array.from({ length: size }, (_, at) => `p${at}`);
  const properties = Object.fromEntries(names.map((name) => [name, { type: "string" }]));
  return { type: "object", properties, ...(requirement === "required" ? { required: names } : {}) };
}

/** The types of a document whose one schema is an object of `size` properties. */
export async function wideObjectRun(size: number, requirement: unknown): Promise<string> {
  const document = documentWith({ O: wideObject(size, requirement as Requirement) });
  return astToString(await openapiTS(document as unknown as OpenAPI3, { silent: true }));
}

/** The types of a document whose one schema is an enum of `size` values, under the options. */
export async function wideEnumRun(size: number, options: unknown): Promise<string> {
  const values = Array.from({ length: size }, (_, at) => `v${at}`);
  const document = documentWith({ E: { type: "string", enum: values } });
  const given = (options ?? {}) as OpenAPITSOptions;
  return astToString(await openapiTS(document as unknown as OpenAPI3, { silent: true, ...given }));
}

/** How each part of a wide `allOf` holds its enum, by the place it is typed at. */
const PART_SHAPES = {
  "an array property": (values: Schema) => ({ type: "array", items: values }),
  "an enum property": (values: Schema) => values,
  "an object property": (values: Schema) => ({ type: "object", properties: { value: values } }),
} satisfies Record<string, (values: Schema) => Schema>;

export const PART_SHAPE_NAMES = Object.keys(PART_SHAPES);

/** Under `--enum`, an `allOf` of `size` objects, each with an enum in a property of its own. */
export async function wideAllOfRun(size: number, shape: unknown): Promise<string> {
  const partOf = PART_SHAPES[shape as keyof typeof PART_SHAPES];
  const parts = Array.from({ length: size }, (_, at) => ({
    type: "object",
    properties: { [`p${at}`]: partOf({ type: "string", enum: [`v${at}`, "shared"] }) },
  }));
  const document = documentWith({ Whole: { allOf: parts } }) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true, enum: true }));
}

/**
 * Under `--enum`, a place enum of `size` values in an `allOf` next to a `$ref` base whose enum
 * lists the same values: each value of the place is looked up in the base's values once.
 */
export async function wideBaseEnumRun(size: number): Promise<string> {
  const values = Array.from({ length: size }, (_, at) => `v${at}`);
  const schemas = {
    Pet: { type: "object", properties: { s: { type: "string", enum: values } } },
    Cat: {
      allOf: [
        { $ref: "#/components/schemas/Pet" },
        { properties: { s: { type: "string", enum: [...values].reverse() } } },
      ],
    },
  };
  const document = documentWith(schemas) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true, enum: true }));
}
