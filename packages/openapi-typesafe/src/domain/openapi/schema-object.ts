/**
 * The parts of an OpenAPI / JSON Schema object that the schema transformer reads. Documents are
 * validated by the loader, so fields are typed as the specification defines them; places where the
 * original generator tolerates other input check the value at run time.
 */

export interface ReferenceSchema {
  readonly $ref: string;
}

/** A schema: an object, a reference, or a boolean schema (`true` allows anything). */
export type Schema = SchemaObject | ReferenceSchema | boolean;

export type SchemaTypeName =
  "string" | "number" | "integer" | "boolean" | "null" | "array" | "object";

export interface SchemaDiscriminator {
  /** Optional since OpenAPI 3.2; a discriminator without it adds no property type. */
  readonly propertyName?: string | null;
  readonly mapping?: Readonly<Record<string, string>> | null;
}

export interface SchemaObject {
  readonly type?: SchemaTypeName | readonly (SchemaTypeName | null)[] | null;
  readonly const?: unknown;
  readonly enum?: readonly unknown[] | null;
  readonly nullable?: boolean | null;
  readonly format?: string | null;
  readonly contentMediaType?: string | null;
  readonly contentEncoding?: string | null;
  readonly properties?: Readonly<Record<string, Schema>> | null;
  readonly required?: readonly string[] | null;
  readonly additionalProperties?: Schema | Readonly<Record<string, never>> | null;
  readonly patternProperties?: Readonly<Record<string, Schema>> | null;
  readonly unevaluatedProperties?: Schema | Readonly<Record<string, never>> | null;
  readonly $defs?: Readonly<Record<string, SchemaObject>> | null;
  readonly items?: Schema | readonly Schema[] | null;
  readonly prefixItems?: readonly Schema[] | null;
  readonly unevaluatedItems?: Schema | null;
  readonly contains?: Schema | null;
  readonly minItems?: number | null;
  readonly maxItems?: number | null;
  readonly allOf?: readonly Schema[] | null;
  readonly anyOf?: readonly Schema[] | null;
  readonly oneOf?: readonly Schema[] | null;
  readonly discriminator?: SchemaDiscriminator | null;
  readonly readOnly?: boolean | null;
  readonly writeOnly?: boolean | null;
  readonly default?: unknown;
  readonly deprecated?: boolean | null;
  readonly "x-enum-varnames"?: readonly string[] | null;
  readonly "x-enumNames"?: readonly string[] | null;
  readonly "x-enum-descriptions"?: readonly string[] | null;
  readonly "x-enumDescriptions"?: readonly string[] | null;
}
