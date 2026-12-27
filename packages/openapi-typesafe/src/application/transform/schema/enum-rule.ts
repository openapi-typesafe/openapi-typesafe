import {
  irIndexedAccess,
  irKeyword,
  irObject,
  irReference,
} from "../../../domain/ir/constructors.js";
import type { IrType } from "../../../domain/ir/nodes.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import { literalType } from "../literal-type.js";
import { refType } from "../ref-type.js";
import { intersectionOf, unionOf } from "../type-combinators.js";
import { baseValuesType } from "./base-enum-type.js";
import { enumRequest, isTsEnum, nameFromPath, tsEnumEntries } from "./enum-declaration.js";
import { enumValuesPointer } from "./enum-values-pointer.js";
import { ownerEnumMembersType } from "./owner-enum.js";
import type { EnumDeclarationRequest, FooterDeclarations } from "./schema-context.js";
import type { SchemaRequest, SchemaRule } from "./schema-rule.js";
import {
  isLiteralEnumNullable,
  isOpenEnum,
  isTsEnumNullable,
  isValueEnum,
} from "./value-schemas.js";

/**
 * `additionalProperties: true` on a string enum keeps other strings allowed but still offers the
 * listed values in editors: `"a" | "b" | (string & {})`.
 */
function withOtherStrings(type: IrType, schema: SchemaObject): IrType {
  if (!isOpenEnum(schema) || schema.type !== "string") {
    return type;
  }
  return unionOf([type, intersectionOf([irKeyword("string"), irObject([])])]);
}

/**
 * The position of the schema in the tuple that transforms it (`prefixItems`, an `items` list)
 * when it is a direct element, wherever the tuple is: a component, a property, an `items`, a
 * union member, a parameter or a body. An enum inside an element's `allOf` is not one: it shares
 * the element's enum with the element's other schemas.
 */
function tupleElement(schema: SchemaObject, request: SchemaRequest): { tupleIndex?: number } {
  const tuple = request.parent;
  if (tuple === undefined) {
    return {};
  }
  const elements = tuple.prefixItems ?? (Array.isArray(tuple.items) ? tuple.items : []);
  const index = (elements as readonly unknown[]).indexOf(schema);
  return index === -1 ? {} : { tupleIndex: index };
}

/** The location the walk of the document types the schema at; none for a `$ref`'s target. */
function walkedLocation(request: SchemaRequest): { walkedAt?: string } {
  return request.isThroughRef ? {} : { walkedAt: request.location.path ?? "" };
}

/**
 * The reference to the enum of a request, for the values it lists. Other requests of the enum's
 * owner may add values to it, so the run's end narrows it to these (`enumReferenceNarrowing`).
 */
function enumReference(footer: FooterDeclarations, request: EnumDeclarationRequest): IrType {
  return { ...irReference(footer.addEnum(request)), enumValues: request.values };
}

const NULL_TYPE = irKeyword("null");

/** The type with `| null` where the schema admits null. */
function nullableIf(type: IrType, isNullable: boolean): IrType {
  return isNullable ? unionOf([type, NULL_TYPE]) : type;
}

/**
 * The schema's own enum, or the enum or literals of a base the `allOf` intersects it with
 * (`baseValuesType`), `null` included where the schema admits it: a base that does not leaves it
 * out. The own enum is declared either way, so code that names it keeps compiling.
 */
function ownOrBaseEnumType(
  schema: SchemaObject,
  values: readonly unknown[],
  declaration: EnumDeclarationRequest,
  request: SchemaRequest,
): IrType {
  const isNullable = isTsEnumNullable(schema, request.context.options);
  const own = enumReference(request.context.footer, declaration);
  const ownMembers = (kept: readonly unknown[]) => [
    { ...own, enumValues: kept as (string | number)[] },
  ];
  const typedValues = isNullable ? [...values, null] : values;
  const based = baseValuesType(typedValues, "enum", ownMembers, request);
  if (based === null) {
    return nullableIf(withOtherStrings(own, schema), isNullable);
  }
  return based.type === null
    ? NULL_TYPE
    : nullableIf(withOtherStrings(based.type, schema), based.isNullKept);
}

function tsEnumType(schema: SchemaObject, request: SchemaRequest): IrType {
  const { options } = request.context;
  // `isTsEnum` admits only strings and numbers, and the fix leaves `null` out of the members.
  const values = tsEnumEntries(schema, options).map(([value]) => value);
  const element = {
    ...tupleElement(schema, request),
    ...walkedLocation(request),
    sharedSlot: request.sharedSlot,
  };
  const declaration = { ...enumRequest(schema, request.location.path, options), ...element };
  const ownerType = ownerEnumMembersType(schema, values, request);
  if (ownerType === null) {
    return ownOrBaseEnumType(schema, values, declaration, request);
  }
  if (request.context.discriminators.enumParentOf(schema)?.isDeclaredByMember) {
    // A member's own enum of its value stays declared, so code that names it keeps compiling.
    enumReference(request.context.footer, declaration);
  }
  return nullableIf(ownerType, isTsEnumNullable(schema, options));
}

/** The item type of an `--enum-values` array: its schema's place in the generated types. */
function enumValuesType(values: readonly (string | number)[], request: SchemaRequest): IrType {
  if (request.valueAccess === "none") {
    // No place has this schema's type alone; the location check keeps this type.
    return unionOf(values.map(literalType));
  }
  const { ref, extract } = enumValuesPointer(request.location.path, request.typePlacement);
  const valuesType = refType(ref, { isDeep: true, extractProperties: extract });
  // A record value (`additionalProperties`) is reached by indexing with `string`.
  return request.valueAccess === "string-index"
    ? irIndexedAccess(valuesType, irKeyword("string"))
    : valuesType;
}

function addEnumValues(schema: SchemaObject, request: SchemaRequest): void {
  const values = (schema.enum ?? []) as (string | number)[];
  request.context.footer.addEnumValues({
    name: `${nameFromPath(request.location.path)}Values`,
    type: enumValuesType(values, request),
    values,
    ...tupleElement(schema, request),
    ...walkedLocation(request),
  });
}

/**
 * The literals of an enum, or of a `const`: as the discriminator owner's enum members or the
 * forms a base admits them in (`baseValuesType`) where they are values of those, else literals.
 * `null` stays a literal: no enum has it as a member. It meets the bases as the other values
 * do, so a base that does not admit it leaves it out, with the warning.
 */
export function literalValuesType(
  schema: SchemaObject,
  values: readonly unknown[],
  request: SchemaRequest,
): IrType[] {
  const listed = values.filter((value) => value !== null);
  const ownerType = listed.length > 0 ? ownerEnumMembersType(schema, listed, request) : null;
  if (ownerType !== null) {
    return [ownerType, ...(listed.length < values.length ? [literalType(null)] : [])];
  }
  const own = (kept: readonly unknown[]) => kept.map(literalType);
  const based = baseValuesType(values, "literal", own, request);
  if (based === null) {
    return values.map(literalType);
  }
  const valuesType = based.type === null ? [] : [based.type];
  return based.isNullKept ? [...valuesType, NULL_TYPE] : valuesType;
}

function literalEnumType(schema: SchemaObject, request: SchemaRequest): IrType {
  const listedValues = schema.enum ?? [];
  // A nullable type admits `null` although the enum may not list it. A listed `null` is repeated,
  // so the printed union keeps the shape the original gives it (`(null)`).
  const values = isLiteralEnumNullable(schema) ? [...listedValues, null] : listedValues;
  const type = withOtherStrings(unionOf(literalValuesType(schema, values, request)), schema);
  const isListable = listedValues.every(
    (value) => typeof value === "string" || typeof value === "number",
  );
  if (request.context.options.enumValues && isListable) {
    addEnumValues(schema, request);
  }
  return type;
}

/**
 * `enum` on anything but an object (object enums are handled as `oneOf`). With
 * `additionalProperties`, only string enums are handled here; others fall through to composition.
 */
export const enumRule: SchemaRule = {
  name: "enum",
  matches: isValueEnum,
  transform(schema, request) {
    return isTsEnum(schema, request.context.options)
      ? tsEnumType(schema, request)
      : literalEnumType(schema, request);
  },
};
