import { irProperty } from "../../../domain/ir/constructors.js";
import type { IrPropertySignature, IrType } from "../../../domain/ir/nodes.js";
import { toPropertyName } from "../../../domain/ir/property-name.js";
import { mappingOf } from "../../../domain/openapi/discriminated-union.js";
import { parseRefPointer } from "../../../domain/openapi/json-pointer.js";
import { literalType } from "../literal-type.js";
import type { Discriminator } from "./schema-context.js";

/**
 * The value a schema has for its parent's discriminator: the mapping key whose target is this
 * schema (a full `$ref` or a bare schema name), else the schema's own name (the last segment).
 */
function discriminatorValue(discriminator: Discriminator, path: string): string | undefined {
  const name = parseRefPointer(path).pop();
  const match = Object.entries(mappingOf(discriminator) ?? {}).find(([, target]) =>
    typeof target === "string" && target.startsWith("#")
      ? parseRefPointer(target).pop() === name
      : target === name,
  );
  return match ? match[0] : name;
}

/**
 * The discriminator property, typed as its literal value (`createDiscriminatorProperty`), or as
 * `valueType` gives it; `valueType` returns null to keep the literal.
 */
export function discriminatorProperty(
  discriminator: Discriminator,
  path: string,
  isReadonly: boolean,
  valueType: (value: string | undefined) => IrType | null = () => null,
): IrPropertySignature {
  const value = discriminatorValue(discriminator, path);
  const type = valueType(value) ?? literalType(value);
  return irProperty(toPropertyName(discriminator.propertyName), type, { isReadonly });
}
