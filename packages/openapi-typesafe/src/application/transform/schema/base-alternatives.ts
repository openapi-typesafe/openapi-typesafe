import { isAbsent } from "../../../domain/openapi/document-reads.js";
import { appendPointer } from "../../../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import { generatedLocationOf } from "../ref-pointer/generated-location.js";
import { expandedBases, partsOf } from "./base-parts.js";
import { isNullWrapped, isObjectNode } from "./base-schemas.js";
import type {
  Alternative,
  AnyValueAlternative,
  BaseSchema,
  ListedAlternative,
} from "./base-types.js";
import { enumRequest, isTsEnum, tsEnumEntries } from "./enum-declaration.js";
import { rankBelow, UNION_RANK } from "./inline-ranks.js";
import { JsonValueSet } from "./json-value-set.js";
import { ownerEnumOf } from "./owner-enum.js";
import type { EnumDeclarationRequest, SchemaContext } from "./schema-context.js";
import { OWN_SLOT, type SchemaRequest } from "./schema-rule.js";
import {
  isLiteralEnumNullable,
  isOpenEnum,
  isTsEnumNullable,
  isValueEnum,
} from "./value-schemas.js";

/**
 * What the type of a base admits at a place, for the values of an enum or `const` there
 * (`baseValuesType`): the base's own keywords, or the variants of its `anyOf` / `oneOf`.
 */

/** The JSON types a `type` keyword can restrict a value to; others (object, array) do not. */
const VALUE_TYPES: Readonly<Record<string, string>> = {
  string: "string",
  number: "number",
  integer: "number",
  boolean: "boolean",
  null: "null",
};

const NULL_TYPE = "null";

/** A printed `| null`: the value null in any form. */
const NULL_ALTERNATIVE: AnyValueAlternative = { kind: "any", types: new Set([NULL_TYPE]) };

/** The JSON type of a value, as `VALUE_TYPES` names it. */
export function valueTypeOf(value: unknown): string {
  return value === null ? NULL_TYPE : typeof value;
}

/**
 * The value types a schema without listed values admits; null for any: no `type`, or one
 * that TypeScript intersects with a value without `never` (an object or an array type).
 */
function anyValueTypes(schema: SchemaObject): ReadonlySet<string> | null {
  const names = Array.isArray(schema.type) ? schema.type : [schema.type];
  const types = names.map((name) => (typeof name === "string" ? VALUE_TYPES[name] : NULL_TYPE));
  if (isAbsent(schema.type) || types.some((type) => type === undefined)) {
    return null;
  }
  return new Set([...(types as string[]), ...(schema.nullable === true ? [NULL_TYPE] : [])]);
}

/**
 * The enum `--enum` declares for a base's schema, where the generator types that schema: at its
 * own location for a schema in the document (`PetMode`), or at the place's location and slot for
 * an inline one, so it is that schema's own enum, not a new one.
 */
export function declarationOf(base: BaseSchema, request: SchemaRequest): EnumDeclarationRequest {
  const { options, refs } = request.context;
  const schema = base.node as SchemaObject;
  if (base.pointer === null) {
    const path = base.inline?.path;
    const slot = base.inline?.slot ?? OWN_SLOT;
    return { ...enumRequest(schema, path, options), isOwnerReference: true, sharedSlot: slot };
  }
  const location = generatedLocationOf(base.pointer, refs);
  return {
    ...enumRequest(schema, location.path, options),
    isOwnerReference: true,
    // A slot of its own, as a pointer has: the base's enum joins the walk's by its values.
    sharedSlot: location.isShared ? JSON.stringify(["$ref", base.pointer]) : OWN_SLOT,
  };
}

/** Whether the enum rule prints the schema with `null`, which it does not list as a value. */
function isPrintedNullable(schema: SchemaObject, request: SchemaRequest): boolean {
  const { options } = request.context;
  return isTsEnum(schema, options)
    ? isTsEnumNullable(schema, options)
    : isLiteralEnumNullable(schema);
}

/**
 * The values of an enum in the form the enum rule prints them (`enumRule`): the members of the
 * owner's enum for a discriminator value (`ownerEnumOf`), the members of its own TypeScript enum,
 * or literals; and `null` where the printed type adds it.
 */
function listedEnum(base: BaseSchema, request: SchemaRequest): Alternative[] {
  const schema = base.node as SchemaObject;
  const { options } = request.context;
  const isEnum = isTsEnum(schema, options);
  const values = isEnum
    ? tsEnumEntries(schema, options).map(([value]) => value)
    : (schema.enum ?? []);
  const owner = isEnum ? ownerEnumOf(schema, values, request) : null;
  const listed: ListedAlternative = {
    kind: "listed",
    form: isEnum ? "enum" : "literal",
    values,
    valueSet: new JsonValueSet(values),
    isOpen: isOpenEnum(schema),
    base,
    ...(owner === null ? {} : { owner }),
  };
  return isPrintedNullable(schema, request) ? [listed, NULL_ALTERNATIVE] : [listed];
}

/**
 * A variant of a base's union, as a base of its own (`anyOf/1` of the base): an alternative of a
 * whole union (`BaseSchema.isAlternative`), after every part of the base (`UNION_RANK`).
 */
function variantBase(
  base: BaseSchema,
  node: unknown,
  steps: readonly [string, number],
  { slots }: Pick<SchemaContext, "slots">,
): BaseSchema {
  // The union's own `| null` is one of its alternatives already (`alternativesOf`).
  const { variant: key, holder } = base;
  const shared = { omitted: [], isInNullable: false, variant: key, holder, isAlternative: true };
  const variant = { ...shared, node };
  if (base.pointer !== null) {
    return { ...variant, pointer: appendPointer(base.pointer, steps), inline: null };
  }
  const inline = base.inline && {
    ...base.inline,
    path: slots.pathBelow(base.inline.path, steps),
    rank: rankBelow(base.inline.rank, UNION_RANK),
  };
  return { ...variant, pointer: null, inline: inline ?? null };
}

/**
 * The alternatives of one variant: those of its first part that lists values, else any value.
 * The variants of a union inside it are its alternatives already (`unionAlternatives`), not parts.
 */
function variantAlternatives(variant: BaseSchema, request: SchemaRequest): Alternative[] {
  const { context } = request;
  const expanded = partsOf(expandedBases([variant], context), false);
  const parts = expanded.filter((part) => part.variant === variant.variant);
  for (const part of parts) {
    const alternatives = alternativesOf(part, request);
    if (alternatives !== null) {
      return [...alternatives];
    }
  }
  return [{ kind: "any", types: commonValueTypes(parts) }];
}

/** The value types that every part admits; null for any, where no part restricts them. */
function commonValueTypes(parts: readonly BaseSchema[]): ReadonlySet<string> | null {
  const restricting = parts.flatMap((part) => {
    const types = isObjectNode(part.node) ? anyValueTypes(part.node) : null;
    return types === null ? [] : [types];
  });
  const [first, ...others] = restricting;
  return first === undefined
    ? null
    : new Set([...first].filter((type) => others.every((types) => types.has(type))));
}

function unionAlternatives(base: BaseSchema, request: SchemaRequest): Alternative[] | null {
  const schema = base.node as SchemaObject;
  const keyword = isAbsent(schema.anyOf) ? "oneOf" : "anyOf";
  const variants = schema.anyOf ?? schema.oneOf;
  if (!Array.isArray(variants) || (!isAbsent(schema.anyOf) && !isAbsent(schema.oneOf))) {
    return null;
  }
  const alternatives = variants.flatMap((variant, index) =>
    variantAlternatives(variantBase(base, variant, [keyword, index], request.context), request),
  );
  return alternatives.some((alternative) => alternative.kind === "listed") ? alternatives : null;
}

/**
 * The alternatives of a base's own keywords (its `allOf` items are bases of their own): the
 * values of its `const` or `enum`, or the alternatives of its union's variants. Null where they
 * list no values, so the base leaves the values of the place as they are. A base inside a printed
 * `| null` admits `null` too (`isNullWrapped`).
 *
 * Read once per base and pass (`BaseReadings.alternatives`): they depend on the base and the
 * pass's context only, and each part of a wide inline `allOf` is a base of every other part.
 */
export function alternativesOf(
  base: BaseSchema,
  request: SchemaRequest,
): readonly Alternative[] | null {
  const memo = request.context.baseReadings?.alternatives;
  const known = memo?.get(base);
  if (known !== undefined) {
    return known;
  }
  const alternatives = readAlternatives(base, request);
  memo?.set(base, alternatives);
  return alternatives;
}

function readAlternatives(base: BaseSchema, request: SchemaRequest): Alternative[] | null {
  const alternatives = ownAlternativesOf(base, request);
  return alternatives !== null && isNullWrapped(base)
    ? [...alternatives, NULL_ALTERNATIVE]
    : alternatives;
}

function ownAlternativesOf(base: BaseSchema, request: SchemaRequest): Alternative[] | null {
  const schema = base.node;
  if (!isObjectNode(schema)) {
    return null;
  }
  if (schema.const !== undefined) {
    const values = [schema.const];
    const valueSet = new JsonValueSet(values);
    return [{ kind: "listed", form: "literal", values, valueSet, isOpen: false, base }];
  }
  if (isValueEnum(schema)) {
    return listedEnum(base, request);
  }
  return unionAlternatives(base, request);
}
