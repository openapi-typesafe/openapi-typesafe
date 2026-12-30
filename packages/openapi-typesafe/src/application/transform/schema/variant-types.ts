import type { IrType } from "../../../domain/ir/nodes.js";
import { listAt, schemaAt } from "../../../domain/openapi/document-reads.js";
import { appendPointer } from "../../../domain/openapi/json-pointer.js";
import type { Schema, SchemaObject } from "../../../domain/openapi/schema-object.js";
import { FIX } from "../../../domain/output-fixes.js";
import { isPrimitiveType, unionOf } from "../type-combinators.js";
import { rankBelow, UNION_RANK } from "./inline-ranks.js";
import { requiredVariantsType } from "./required-variants.js";
import type { SchemaRequest } from "./schema-rule.js";
import { intersectedWithUnion } from "./variant-twins.js";

/**
 * The `anyOf` and `oneOf` of a schema applied to the type of its core and `allOf`
 * (`compositionType`).
 */

/**
 * `anyOf` / `oneOf` variants; the position is part of the path so nested names stay unique. A
 * base intersects the union, so it intersects each variant: the variants keep the bases. A variant
 * comes after every part of the schema that holds it (`UNION_RANK`).
 */
function variantTypes(
  variants: readonly Schema[],
  keyword: "anyOf" | "oneOf",
  request: SchemaRequest,
): IrType[] {
  return variants.map((_, index) => {
    const path = appendPointer(request.location.path, [keyword, index]);
    return request.transformNested(
      schemaAt(variants, index, path),
      { ...request.location, path },
      { baseSchemas: request.baseSchemas, inlineRank: rankBelow(request.inlineRank, UNION_RANK) },
    );
  });
}

function oneOfType(previous: IrType | null, variants: readonly IrType[]): IrType {
  // Only `oneOf` may list primitives; then it stays a flat union.
  if (variants.every(isPrimitiveType)) {
    return unionOf([...(previous === null ? [] : [previous]), ...variants]);
  }
  const union = unionOf(variants);
  return previous === null ? union : intersectedWithUnion(previous, union);
}

/**
 * `anyOf` is a union: TypeScript unions are not exclusive, which matches anyOf better than oneOf.
 * By default the sibling type is one more member, as in the original. With `anyof-properties` it
 * is intersected with the union, so it applies to every variant (#2380); for a `type` list, each
 * listed type has applied `anyOf` already (`multipleTypes`), so the list is the whole type.
 */
function anyOfType(
  previous: IrType | null,
  schema: SchemaObject,
  request: SchemaRequest,
): IrType | null {
  const variants = variantTypes(schemaListAt(schema, "anyOf"), "anyOf", request);
  if (variants.length === 0 || previous === null) {
    return variants.length === 0 ? previous : unionOf(variants);
  }
  if (!request.context.options.fixes.has(FIX.ANYOF_PROPERTIES)) {
    return unionOf([previous, ...variants]);
  }
  return Array.isArray(schema.type) ? previous : intersectedWithUnion(previous, unionOf(variants));
}

/** The list of schemas under a keyword; each is checked where it is typed. */
function schemaListAt(schema: SchemaObject, keyword: "anyOf" | "oneOf" | "enum") {
  return listAt(schema, keyword) as readonly Schema[];
}

/** Object enums are written as `oneOf` over their values. */
function oneOfVariants(schema: SchemaObject): readonly Schema[] {
  if (schema.oneOf) {
    return schemaListAt(schema, "oneOf");
  }
  const isObjectEnum = schema.type === "object" && Boolean(schema.enum);
  return isObjectEnum ? schemaListAt(schema, "enum") : [];
}

/** `anyOf`, then `oneOf`, applied to the core and `allOf` type (`anyof-oneof-required` first). */
export function variantsType(
  previous: IrType | null,
  schema: SchemaObject,
  request: SchemaRequest,
): IrType | null {
  const type =
    requiredVariantsType(previous, schema, schema.anyOf ?? [], request) ??
    anyOfType(previous, schema, request);
  const oneOfRequired = requiredVariantsType(type, schema, schema.oneOf ?? [], request);
  if (oneOfRequired !== null) {
    return oneOfRequired;
  }
  const oneOf = variantTypes(oneOfVariants(schema), "oneOf", request);
  return oneOf.length > 0 ? oneOfType(type, oneOf) : type;
}
