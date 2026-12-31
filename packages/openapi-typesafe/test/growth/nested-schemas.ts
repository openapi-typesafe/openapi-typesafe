import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/** One schema nested `size` levels deep through one keyword or several, through the entry point. */

type Schema = Record<string, unknown>;

/** The keywords that hold the next level; `mixed` takes them in turn. */
const HOLDERS = {
  arrays: (inner: Schema) => ({ type: "array", items: inner }),
  objects: (inner: Schema) => ({ type: "object", properties: { next: inner } }),
  records: (inner: Schema) => ({ type: "object", additionalProperties: inner }),
  tuples: (inner: Schema) => ({ type: "array", prefixItems: [{ type: "string" }, inner] }),
  unions: (inner: Schema) => ({ oneOf: [{ type: "number" }, inner] }),
  intersections: (inner: Schema) => ({ allOf: [{ type: "object" }, inner] }),
} satisfies Record<string, (inner: Schema) => Schema>;

export const NESTINGS = [...Object.keys(HOLDERS), "mixed"];

/** An enum at the end, so `--enum` names one at the deepest place. */
const DEEPEST = { type: "string", enum: ["deepest value"] };

export function nestedSchema(levels: number, nesting: string): Schema {
  const all = Object.values(HOLDERS);
  const holders = nesting === "mixed" ? all : [HOLDERS[nesting as keyof typeof HOLDERS]];
  let schema: Schema = DEEPEST;
  for (let level = 0; level < levels; level += 1) {
    schema = (holders[level % holders.length] as (inner: Schema) => Schema)(schema);
  }
  return schema;
}

export async function nestedRun(
  levels: number,
  nesting: unknown,
  options: OpenAPITSOptions = {},
): Promise<string> {
  const document = documentWith({ Deep: nestedSchema(levels, nesting as string) });
  const run = { silent: true, ...options };
  return astToString(await openapiTS(document as unknown as OpenAPI3, run));
}

/** As `nestedRun`, with the enums that read where a schema is among those at its location. */
export const nestedEnumRun = (levels: number, nesting: unknown) =>
  nestedRun(levels, nesting, { enum: true });
