import { ERROR_CODES, OpenAPITypesafeError } from "../../../domain/errors.js";
import { irKeyword } from "../../../domain/ir/constructors.js";
import type { IrType } from "../../../domain/ir/nodes.js";
import { isSameIrType } from "../../../domain/ir/same-type.js";
import type { Schema, SchemaObject } from "../../../domain/openapi/schema-object.js";
import { schemaRefType } from "../ref-pointer/pointer-type.js";
import { UNKNOWN_TYPE } from "../shared-types.js";
import { unionOf } from "../type-combinators.js";
import { NO_BASE_SCHEMAS } from "./base-parts.js";
import type { BaseParts, InlineRank } from "./base-types.js";
import { compositionType } from "./composition-type.js";
import { enumRule, literalValuesType } from "./enum-rule.js";
import { LOCATION_RANK } from "./inline-ranks.js";
import { refWithSiblingsAsAllOf } from "./ref-siblings.js";
import type { SchemaContext, SchemaLocation } from "./schema-context.js";
import {
  AT_LOCATION,
  OWN_SLOT,
  type SchemaRequest,
  type SchemaRule,
  type SharedSlot,
  type TypePlacement,
  type ValueAccess,
} from "./schema-rule.js";

export class InvalidSchemaError extends OpenAPITypesafeError {
  constructor(schema: unknown, path: string | undefined) {
    const received = Array.isArray(schema) ? "Array" : typeof schema;
    super({
      code: ERROR_CODES.SCHEMA_OBJECT_INVALID,
      message: `Expected SchemaObject, received ${received} at ${path}`,
      details: { path, received },
    });
    this.name = "InvalidSchemaError";
  }
}

/** Shape rules in the original precedence; composition handles everything they do not match. */
const SHAPE_RULES: readonly SchemaRule[] = [
  {
    name: "$ref",
    matches: (schema) => "$ref" in schema,
    transform: (schema, request) => schemaRefType((schema as { $ref: string }).$ref, request),
  },
  {
    name: "const",
    // `const: null` is the value null (JSON Schema §6.1.3); the original read it as no `const`.
    matches: (schema) => schema.const !== undefined,
    transform: (schema, request) => unionOf(literalValuesType(schema, [schema.const], request)),
  },
  enumRule,
];

/** A schema checked for its input shape, or the type of a non-object schema. */
type CheckedSchema = { readonly type: IrType } | { readonly schema: SchemaObject };

/** A missing schema is `never`; `true` allows anything; other non-objects are invalid. */
function checkSchema(schema: unknown, path: string | undefined): CheckedSchema {
  if (!schema) {
    return { type: irKeyword("never") };
  }
  if (schema === true) {
    return { type: UNKNOWN_TYPE };
  }
  if (Array.isArray(schema) || typeof schema !== "object") {
    throw new InvalidSchemaError(schema, path);
  }
  return { schema: schema as SchemaObject };
}

/** How a schema is transformed: where its value is read, and the schema that nests it. */
interface TransformCall {
  readonly valueAccess: ValueAccess;
  readonly parent?: SchemaObject | undefined;
  readonly isThroughRef: boolean;
  readonly sharedSlot: SharedSlot;
  readonly typePlacement?: TypePlacement | undefined;
  readonly baseSchemas: BaseParts;
  readonly inlineRank: InlineRank;
}

/** A schema the document transforms itself: walked, at a location of its own. */
const WALKED_ROOT = {
  isThroughRef: false,
  sharedSlot: OWN_SLOT,
  baseSchemas: NO_BASE_SCHEMAS,
  inlineRank: LOCATION_RANK,
};

/** The request of `schema`; the schemas it transforms get it as their `parent`. */
function request(
  schema: SchemaObject,
  location: SchemaLocation,
  context: SchemaContext,
  call: TransformCall,
): SchemaRequest {
  context.workMeter?.add(1);
  return {
    location,
    context,
    valueAccess: call.valueAccess,
    parent: call.parent,
    isThroughRef: call.isThroughRef,
    sharedSlot: call.sharedSlot,
    typePlacement: call.typePlacement,
    baseSchemas: call.baseSchemas,
    inlineRank: call.inlineRank,
    // A schema nested in a `$ref` target is typed for that `$ref` too.
    transformNested: (nested, nestedLocation, nestedCall = {}) =>
      transformWithin(nested, nestedLocation, context, {
        valueAccess: nestedCall.valueAccess ?? AT_LOCATION,
        parent: nestedCall.parent ?? schema,
        isThroughRef: call.isThroughRef || nestedCall.isThroughRef === true,
        sharedSlot: nestedCall.sharedSlot ?? call.sharedSlot,
        typePlacement: nestedCall.typePlacement ?? call.typePlacement,
        baseSchemas: nestedCall.baseSchemas ?? NO_BASE_SCHEMAS,
        inlineRank: nestedCall.inlineRank ?? call.inlineRank,
      }),
  };
}

function shapeWithin(
  schema: Schema | null | undefined,
  location: SchemaLocation,
  context: SchemaContext,
  call: TransformCall,
): IrType {
  const checked = checkSchema(schema, location.path);
  if ("type" in checked) {
    return checked.type;
  }
  const shaped = refWithSiblingsAsAllOf(checked.schema, context.options) ?? checked.schema;
  const current = request(shaped, location, context, call);
  const rule = SHAPE_RULES.find((candidate) => candidate.matches(shaped));
  return rule ? rule.transform(shaped, current) : compositionType(shaped, current);
}

function transformWithin(
  schema: Schema | null | undefined,
  location: SchemaLocation,
  context: SchemaContext,
  call: TransformCall,
): IrType {
  const type = shapeWithin(schema, location, context, call);
  const replaced = context.callbacks.postTransform(type, location);
  if (replaced === null || isSameIrType(replaced, type)) {
    // The same type read back keeps what the run marks on it (`enumValues`, choices).
    return type;
  }
  context.replacedTypes?.record();
  return replaced;
}

/**
 * Transform a schema without the `postTransform` callback (the original
 * `transformSchemaObjectWithComposition`). Nested schemas still get `postTransform`.
 */
export function transformSchemaShape(
  schema: Schema | null | undefined,
  location: SchemaLocation,
  context: SchemaContext,
  valueAccess: ValueAccess = AT_LOCATION,
): IrType {
  return shapeWithin(schema, location, context, { valueAccess, ...WALKED_ROOT });
}

/** Transform a schema to IR, then apply `postTransform` (the original `transformSchemaObject`). */
export function transformSchema(
  schema: Schema | null | undefined,
  location: SchemaLocation,
  context: SchemaContext,
  valueAccess: ValueAccess = AT_LOCATION,
): IrType {
  return transformWithin(schema, location, context, { valueAccess, ...WALKED_ROOT });
}

/** `transformSchema` of a schema the generated types hold elsewhere (`TypePlacement`). */
export function transformPlacedSchema(
  schema: Schema | null | undefined,
  location: SchemaLocation,
  context: SchemaContext,
  typePlacement: TypePlacement,
): IrType {
  return transformWithin(schema, location, context, {
    valueAccess: AT_LOCATION,
    ...WALKED_ROOT,
    typePlacement,
  });
}
