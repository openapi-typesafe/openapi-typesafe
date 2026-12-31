import type { ContentMap } from "./media-type-object.js";
import type { ReferenceSchema, Schema } from "./schema-object.js";

export type ParameterLocation = "query" | "header" | "path" | "cookie";

/** Every parameter location, in the order the generated `parameters` type lists them. */
export const PARAMETER_LOCATIONS: readonly ParameterLocation[] = Object.freeze([
  "query",
  "header",
  "path",
  "cookie",
]);

/**
 * The OpenAPI 3.2 location of a parameter that is the whole query string, described by `content`.
 * Its type becomes the `query` member of `parameters` (ADR-020).
 */
export const QUERYSTRING_LOCATION = "querystring";

/** The parts of a Parameter Object the generator reads (OpenAPI 3.2 §4.8.12). */
export interface ParameterObject {
  readonly name: string;
  readonly in: ParameterLocation | typeof QUERYSTRING_LOCATION;
  readonly required?: boolean | null;
  readonly deprecated?: boolean | null;
  /** How the value is serialized; `form` for `in: query` when absent (§4.8.12.4). */
  readonly style?: string | null;
  /** Whether an array or object value is sent as several values; true for `form` when absent. */
  readonly explode?: boolean | null;
  readonly schema?: Schema | null;
  readonly content?: ContentMap | null;
}

export type ParameterOrReference = ParameterObject | ReferenceSchema;

/**
 * The key a parameter has in the generated types. A document may give a name that is no text
 * (`name:` or `name: 3`), and a `$ref` to the parameter must read the key the member has.
 */
export function parameterKey({ name }: { readonly name: unknown }): string {
  return String(name);
}
