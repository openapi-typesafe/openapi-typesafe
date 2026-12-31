import { isAbsent } from "../../../domain/openapi/document-reads.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import { FIX } from "../../../domain/output-fixes.js";
import { isDeprecated } from "../document-entries.js";
import type { SchemaContext, SchemaOptions } from "./schema-context.js";

/**
 * What the shape rules decide about a schema that lists values, read in one place: the rules
 * that print it (`schemaTransform`) and the reader of the schemas an `allOf` intersects with it
 * (`base-schemas.ts`) must agree, or a value is typed in a form the printed type does not have.
 */

function hasAdditionalProperties(schema: SchemaObject): boolean {
  return "additionalProperties" in schema && Boolean(schema.additionalProperties);
}

/** Whether the `const` rule types the schema; `const: null` is the value null. */
export function isConstSchema(schema: SchemaObject): boolean {
  return schema.const !== undefined;
}

/**
 * Whether the enum rule types the schema: `enum` on anything but an object (object enums are
 * typed as `oneOf`). With `additionalProperties`, only a string enum.
 */
export function isValueEnum(schema: SchemaObject): boolean {
  const isCandidate =
    Array.isArray(schema.enum) && schema.type !== "object" && !("properties" in schema);
  return isCandidate && (!hasAdditionalProperties(schema) || schema.type === "string");
}

/**
 * Whether a value rule types the schema, which then ignores its `allOf`, as upstream does: the
 * `const` rule or the enum rule.
 */
export function isTypedByValues(schema: SchemaObject): boolean {
  return isConstSchema(schema) || isValueEnum(schema);
}

/**
 * Whether the composition rule prints `| null` around the schema's type (`compositionType`):
 * OpenAPI 3.0 `nullable: true` on a schema that no value rule types. The reader of the bases
 * admits `null` at such a schema and at every part of its `allOf` or union (`isNullWrapped`).
 */
export function isCompositionNullable(schema: SchemaObject): boolean {
  return !isTypedByValues(schema) && Boolean(schema.nullable);
}

/** Whether an enum the enum rule types also admits strings it does not list. */
export function isOpenEnum(schema: SchemaObject): boolean {
  return hasAdditionalProperties(schema);
}

/**
 * Whether `null` is a valid value of an enum: it is in `enum` and the schema's type admits it
 * (`type` absent or listing `"null"`, or OpenAPI 3.0 `nullable: true`). Both keywords must pass.
 */
function isNullAllowed(schema: SchemaObject): boolean {
  const { type } = schema;
  const isTypeNullable =
    isAbsent(type) || (Array.isArray(type) && type.includes("null")) || Boolean(schema.nullable);
  return (schema.enum ?? []).includes(null) && isTypeNullable;
}

/** Whether a TypeScript enum (`--enum`) is printed with `| null`: the `nullable-enums` fix. */
export function isTsEnumNullable(schema: SchemaObject, options: SchemaOptions): boolean {
  return options.fixes.has(FIX.NULLABLE_ENUMS) && isNullAllowed(schema);
}

/** Whether an enum kept as a union of literals adds `null` for its type (`nullable`, a list). */
export function isLiteralEnumNullable(schema: SchemaObject): boolean {
  return (Array.isArray(schema.type) && schema.type.includes("null")) || Boolean(schema.nullable);
}

/**
 * Whether `--exclude-deprecated` drops a property: its schema (`documentEntries`, also next to a
 * `$ref`), or its `$ref` target, is deprecated. The type of its object has no such property.
 */
export function isExcludedProperty(
  value: unknown,
  context: Pick<SchemaContext, "options" | "refs">,
): boolean {
  if (!context.options.excludeDeprecated || typeof value !== "object" || value === null) {
    return false;
  }
  if (isDeprecated(value)) {
    return true;
  }
  const ref = "$ref" in value && value.$ref ? value.$ref : undefined;
  const resolved = typeof ref === "string" ? context.refs.resolve(ref) : value;
  return Boolean((resolved as SchemaObject | undefined)?.deprecated);
}
