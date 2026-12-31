import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/**
 * `levels` schemas that each refer twice to the next one from values without a type, where the
 * bundler puts the target in the place of the `$ref`: 2^levels places of a few hundred objects.
 */

const schemaRef = (level: number) => ({ $ref: `#/components/schemas/S${level}` });

/** The keys that hold the two references: extensions, or keywords no dialect defines. */
export const REFERRING_KEYS = {
  extensions: ["x-left", "x-right"],
  "unknown keywords": ["left", "right"],
  "an extension and default": ["x-left", "default"],
  "an extension and const": ["x-left", "const"],
  "an extension and description": ["x-left", "description"],
} as const;
export type ReferringKeys = keyof typeof REFERRING_KEYS;

export function doublingDocument(
  levels: number,
  keys: ReferringKeys,
  last: Record<string, unknown> = { type: "string" },
): Record<string, unknown> {
  const [left, right] = REFERRING_KEYS[keys];
  const schemas = Array.from({ length: levels }, (_, at) => [
    `S${at}`,
    { type: "object", [left]: schemaRef(at + 1), [right]: schemaRef(at + 1) },
  ]);
  return documentWith({
    ...Object.fromEntries(schemas),
    [`S${levels}`]: last,
    // Reads what an extension holds, so the check for endless inline types walks it too.
    Reader: { properties: { read: { $ref: `#/components/schemas/S0/${left}` } } },
  });
}

/** The options under which every pass over the whole document runs. */
const EVERY_PASS: OpenAPITSOptions = { silent: true, excludeDeprecated: true, fix: ["all"] };

export async function doublingRun(levels: number, keys: unknown): Promise<string> {
  const document = doublingDocument(levels, keys as ReferringKeys);
  return astToString(await openapiTS(document as unknown as OpenAPI3, EVERY_PASS));
}
