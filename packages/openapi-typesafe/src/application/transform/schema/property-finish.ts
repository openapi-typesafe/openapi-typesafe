import { irReference } from "../../../domain/ir/constructors.js";
import type { IrPropertySignature, IrType } from "../../../domain/ir/nodes.js";
import { isSameIrType } from "../../../domain/ir/same-type.js";
import type { Schema } from "../../../domain/openapi/schema-object.js";
import { schemaCommentOptionsOf, withSchemaComment } from "../schema-comment.js";
import type { AccessFlags } from "./access-flags.js";
import type { SchemaLocation, SchemaOptions } from "./schema-context.js";
import type { SchemaRequest } from "./schema-rule.js";

/**
 * The last steps of an object's property (`objectType`): the read and write markers, the user's
 * `transformProperty`, and the schema's comment.
 */

/** `--read-write-markers`: `$Read<T>` / `$Write<T>`, unless the property is both or neither. */
export function withReadWriteMarker(
  type: IrType,
  flags: AccessFlags,
  options: SchemaOptions,
): IrType {
  if (!options.readWriteMarkers || flags.isReadOnly === flags.isWriteOnly) {
    return type;
  }
  return irReference(flags.isReadOnly ? "$Read" : "$Write", [type]);
}

/**
 * The property `transformProperty` returns. The same type read back keeps what the run marks on
 * it (`enumValues`, choices); any other type is a replacement (`ReplacedTypes`).
 */
function transformedProperty(
  property: IrPropertySignature,
  schema: Schema,
  location: SchemaLocation,
  request: SchemaRequest,
): IrPropertySignature {
  const replaced = request.context.callbacks.transformProperty(property, schema, location);
  if (replaced === null) {
    return property;
  }
  if (isSameIrType(replaced.type, property.type)) {
    return { ...replaced, type: property.type };
  }
  request.context.replacedTypes?.record();
  return replaced;
}

/** Apply `transformProperty`, then the schema's JSDoc. */
export function finishProperty(
  property: IrPropertySignature,
  schema: Schema,
  path: string,
  request: SchemaRequest,
): IrPropertySignature {
  const location = { ...request.location, path };
  const transformed = transformedProperty(property, schema, location, request);
  // The original adds the schema's comment after any comment the callback set.
  return withSchemaComment(
    transformed,
    schema,
    schemaCommentOptionsOf(request.context.options.fixes),
  );
}
