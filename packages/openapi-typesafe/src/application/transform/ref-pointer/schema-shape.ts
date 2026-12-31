import { isAbsent } from "../../../domain/openapi/document-reads.js";
import { isJsonObject, type JsonObject } from "./located-node.js";

/**
 * Which kind of type the generator writes for a schema, as the `$ref` pointer walk reads it
 * (ADR-026): an object, an array, or a schema whose object keywords `objectType` types.
 */

function typeNames(node: JsonObject): readonly unknown[] {
  return Array.isArray(node.type) ? node.type : [node.type];
}

/**
 * Whether the generated type is an object. One `type` name decides alone: `type: string` with
 * `properties` or `items` is `string`, as `coreType` matches the `type` before the keywords.
 */
export function isObjectShape(node: JsonObject): boolean {
  if (typeof node.type === "string") {
    return node.type === "object";
  }
  return (
    typeNames(node).includes("object") ||
    "properties" in node ||
    "additionalProperties" in node ||
    "patternProperties" in node
  );
}

/** Whether the generated type is an array; one `type` name decides alone (`isObjectShape`). */
export function isArrayShape(node: JsonObject): boolean {
  if (typeof node.type === "string") {
    return node.type === "array";
  }
  return typeNames(node).includes("array") || "items" in node;
}

/** Whether `objectType` writes a type for the schema; the same test as there. */
export function hasObjectKeywords(node: JsonObject): boolean {
  const hasProperties = isJsonObject(node.properties) && Object.keys(node.properties).length > 0;
  return (
    hasProperties || Boolean(node.additionalProperties || node.patternProperties || node.$defs)
  );
}

const UNEVALUATED_PROPERTIES = "unevaluatedProperties";

/** Whether `key` is the discriminator's own property, which the discriminator scan may change. */
export function isDiscriminatorKey(node: JsonObject, key: string): boolean {
  const { discriminator } = node;
  return isJsonObject(discriminator) && discriminator.propertyName === key;
}

/**
 * Whether `key` names an `unevaluatedProperties` schema that the type ignores (no fix, or next to
 * `additionalProperties`). The original then reads another member, or `never` of
 * `Record<string, never>`, not the target, so the key counts as missing. `false` is `never`, as
 * the original reads it, and a property of that name is read as the property.
 */
export function isIgnoredUnevaluatedKey(node: JsonObject, key: string): boolean {
  const value = node[UNEVALUATED_PROPERTIES];
  const properties = isJsonObject(node.properties) ? node.properties : {};
  const isIgnoredSchema = !isAbsent(value) && value !== false;
  return key === UNEVALUATED_PROPERTIES && isIgnoredSchema && !Object.hasOwn(properties, key);
}

const NULL_TYPE_NAME = "null";

/**
 * The schema with its `anyOf` / `oneOf` read as the generator joins them where a `type` list has
 * one type besides `null` (`[object]`, or `[object, "null"]` as `NonNullable` reads it): with that
 * type alone. The generator types the variants on the listed type's member (`multipleTypes`) and
 * adds `null` next to it, so without `null` they join the base as they do for `type: object`. Any
 * other schema stays as it is.
 */
export function withVariantsOfListedType(node: JsonObject): JsonObject {
  const names = Array.isArray(node.type) ? node.type : [];
  const others = names.filter((name) => name !== NULL_TYPE_NAME);
  const hasVariants = "anyOf" in node || "oneOf" in node;
  const [only] = others;
  return hasVariants && others.length === 1 ? { ...node, type: only } : node;
}

/** Whether the schema has `allOf`, `anyOf` or `oneOf`. */
export function isComposed(node: JsonObject): boolean {
  return "allOf" in node || "anyOf" in node || "oneOf" in node;
}
