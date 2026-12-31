import { irKeyword, irRecord } from "../../../domain/ir/constructors.js";
import type { IrType } from "../../../domain/ir/nodes.js";
import { derivedFrom } from "../../../domain/openapi/derived-object.js";
import {
  EXPECTED,
  isAbsent,
  objectListAt,
  refOfReference,
} from "../../../domain/openapi/document-reads.js";
import type { Schema, SchemaObject } from "../../../domain/openapi/schema-object.js";
import { FIX } from "../../../domain/output-fixes.js";
import { requirableRefType } from "../ref-pointer/pointer-type.js";
import { UNKNOWN_TYPE } from "../shared-types.js";
import { intersectionOf, nullableOf, omitKeys, withRequiredKeys } from "../type-combinators.js";
import { expandedBases } from "./base-parts.js";
import { isReadingBases, variantBases } from "./base-schemas.js";
import type { BaseSchema } from "./base-types.js";
import { coreType } from "./core-type.js";
import { unionItemOf, unionOwnKeywords } from "./discriminated-union.js";
import { inlineParts, OWN_KEYWORDS_PART, partRequest, withBases } from "./intersected-parts.js";
import { allOfMembers } from "./presence-members.js";
import { requiredKeysOf } from "./required-keys.js";
import { OWN_SLOT, type SchemaRequest } from "./schema-rule.js";
import type { SiblingParts } from "./sibling-parts.js";
import { unevaluatedPropertiesType } from "./unevaluated-properties.js";
import { isCompositionNullable, isExcludedProperty } from "./value-schemas.js";
import { variantsType } from "./variant-types.js";

/** Whether an `allOf` item, which `allOfItems` checked to be an object, is a `$ref`. */
function isRefItem(item: Schema): item is { readonly $ref: string } {
  return "$ref" in (item as object);
}

/** Whether the type of the target has the property: `--exclude-deprecated` may leave it out. */
function hasTypedProperty(target: SchemaObject, key: string, request: SchemaRequest): boolean {
  const { properties } = target;
  if (isAbsent(properties) || !Object.hasOwn(properties, key)) {
    return false;
  }
  return Boolean(properties[key]) && !isExcludedProperty(properties[key], request.context);
}

/**
 * The parent's `required` keys that the type of the target at `ref` has: `WithRequired` with any
 * other key does not compile. A target that the discriminator
 * scan gave its property got none: the scan made that property required, but the other keys were
 * lost too. With `discriminator-member-required` only keys the target requires already are left
 * out (#2162).
 */
function keysToRequire(
  ref: string,
  target: SchemaObject,
  required: readonly string[],
  request: SchemaRequest,
): readonly string[] {
  const defined = required.filter((key) => hasTypedProperty(target, key, request));
  if (!request.context.discriminators.isHandled(ref)) {
    return defined;
  }
  if (!request.context.options.fixes.has(FIX.DISCRIMINATOR_MEMBER_REQUIRED)) {
    return [];
  }
  return defined.filter((key) => !requiredKeysOf(target)?.includes(key));
}

/** A `$ref` item gets the parent's `required` keys that its target defines (`WithRequired`). */
function refItemType(
  item: { readonly $ref: string },
  required: readonly string[],
  request: SchemaRequest,
): IrType {
  const type = request.transformNested(item, request.location);
  const resolved = request.context.refs.resolve(item.$ref) as SchemaObject | undefined;
  if (!resolved || typeof resolved !== "object" || !("properties" in resolved)) {
    return type;
  }
  const keys = keysToRequire(item.$ref, resolved, required, request);
  if (keys.length === 0) {
    return type;
  }
  request.context.footer.requireWithRequired();
  return withRequiredKeys(requirableRefType(item.$ref, type, request), keys);
}

/** An inline item merges the parent's `required` keys with its own. */
function inlineItemType(item: Schema, required: readonly string[], request: SchemaRequest): IrType {
  const own = requiredKeysOf(item as SchemaObject) ?? [];
  return request.transformNested(
    derivedFrom(item as object, {
      ...(item as SchemaObject),
      required: [...required, ...own],
    }),
    request.location,
    { baseSchemas: request.baseSchemas, inlineRank: request.inlineRank },
  );
}

/**
 * The union's own keywords at the union's location, so nested names (enums) stay the union's:
 * a component's location, which the walk of the union types it at alone.
 * Null when the union has none.
 */
function ownKeywordsType(own: SchemaObject, ref: string, request: SchemaRequest): IrType | null {
  const location = { ...request.location, path: ref };
  // Only the enum rule reads `sharedSlot`, from the request each nested call builds, and
  // `combinedType` applies no rule to `own` itself: the slot is reset on the nested calls.
  const atOwnLocation: SchemaRequest = {
    ...request,
    location,
    sharedSlot: OWN_SLOT,
    transformNested: (nested, nestedLocation, call = {}) =>
      request.transformNested(nested, nestedLocation, { sharedSlot: OWN_SLOT, ...call }),
  };
  return combinedType(own, atOwnLocation);
}

/** How an `allOf` item is typed (`allOfItemType`). */
interface AllOfItemShape {
  readonly ref: string | undefined;
  /** The item is a discriminated union whose member this schema is: its own keywords. */
  readonly isOwnKeywords: boolean;
  /** The keys its type leaves out (`Omit`), which the parent redefines. */
  readonly omitted: readonly string[];
}

/**
 * An `allOf` item; one with a discriminator omits that property (the parent redefines it). A
 * `$ref` to a discriminated union is not such a parent: for a member of the union it is the
 * union's own keywords, since the union contains the member (#1665); with
 * `allof-discriminated-union` it is the union, since `Omit` on a union drops keys (#1464), unless
 * the union's mapping names the schema: then it is a member, as the discriminator scan has it.
 */
function allOfItemShape(item: Schema, request: SchemaRequest): AllOfItemShape {
  const ref = isRefItem(item) ? refOfReference(item) : undefined;
  const discriminator =
    (ref !== undefined && request.context.discriminators.objectAt(ref)) ||
    (item as SchemaObject).discriminator;
  const propertyName = discriminator?.propertyName;
  const unionItem = ref !== undefined && propertyName ? unionItemOf(ref, request) : undefined;
  if (propertyName && unionItem?.isMember) {
    return { ref, isOwnKeywords: true, omitted: [propertyName] };
  }
  const isUnion =
    unionItem !== undefined &&
    !unionItem.isMapped &&
    request.context.options.fixes.has(FIX.ALLOF_DISCRIMINATED_UNION);
  if (!propertyName || isUnion) {
    return { ref, isOwnKeywords: false, omitted: [] };
  }
  // With `discriminator-values` the schema also redefines the properties of other owners above
  // it, so no item may keep a value of its own for them (a parent mapped as `content`).
  const { path } = request.location;
  const others = path === undefined ? [] : request.context.discriminators.otherPropertiesAt(path);
  return { ref, isOwnKeywords: false, omitted: [propertyName, ...others] };
}

function allOfItemType(
  item: Schema,
  required: readonly string[],
  request: SchemaRequest,
): IrType | null {
  const shape = allOfItemShape(item, request);
  if (shape.ref !== undefined && shape.isOwnKeywords) {
    const union = unionItemOf(shape.ref, request)?.union as SchemaObject;
    const own = unionOwnKeywords(union, shape.omitted[0] as string, required);
    return ownKeywordsType(own, shape.ref, request);
  }
  const type =
    shape.ref !== undefined
      ? refItemType({ $ref: shape.ref }, required, request)
      : inlineItemType(item, required, request);
  return shape.omitted.length === 0 ? type : omitKeys(type, shape.omitted);
}

/**
 * The `allOf` `$ref` items as bases, but for the keys each type leaves out; the union's own
 * keywords of a member are no base.
 */
function allOfRefBases(items: readonly Schema[], request: SchemaRequest): BaseSchema[] {
  return items.flatMap((item): BaseSchema[] => {
    const shape = isRefItem(item) ? allOfItemShape(item, request) : undefined;
    if (shape?.ref === undefined || shape.isOwnKeywords) {
      return [];
    }
    return [refBase(shape.ref, shape.omitted, null)];
  });
}

function refBase(pointer: string, omitted: readonly string[], variant: string | null): BaseSchema {
  const node = undefined;
  const shared = { isInNullable: false, holder: null, isAlternative: false };
  return { ...shared, pointer, node, inline: null, omitted, variant };
}

/**
 * The variants of the place's unions as bases (`variant`): each variant is intersected with the
 * place. An inline one is typed at the place's location, below it (`variantTypes`), and is a
 * later part than the own keywords and `allOf` (`UNION_RANK`): the union is intersected after
 * them, and its variants are typed without them, so they keep their own enums.
 */
function placeVariantBases(schema: SchemaObject, request: SchemaRequest): BaseSchema[] {
  // The place holds the union, so its variants come after its parts (`inlineVariantBase`).
  const inline = {
    path: request.location.path,
    slot: request.sharedSlot,
    rank: request.inlineRank,
  };
  const place = { pointer: null, node: schema, inline, omitted: [], isInNullable: false };
  const base = { ...place, variant: null, holder: null, isAlternative: false };
  return variantBases(base, request.context);
}

/**
 * The request for the parts of a schema that its `allOf` `$ref` items and the `$ref` variants of
 * its unions are intersected with: its own keywords and its inline items. Each is a base at their
 * place (`baseSchemas`); the `allOf` items come first.
 */
function withRefBases(
  schema: SchemaObject,
  items: readonly Schema[],
  request: SchemaRequest,
): SchemaRequest {
  if (!isReadingBases(request.context)) {
    return request;
  }
  const bases = [...allOfRefBases(items, request), ...placeVariantBases(schema, request)];
  return withBases(request, expandedBases(bases, request.context));
}

function allOfTypes(
  items: readonly Schema[],
  required: readonly string[],
  parts: SiblingParts,
  request: SchemaRequest,
): IrType[] {
  return items.flatMap((item, index) => {
    const itemRequest = partRequest(parts, OWN_KEYWORDS_PART + index + 1, request);
    return allOfItemType(item, required, itemRequest) ?? [];
  });
}

/**
 * The parent's `required` keys, plus the keys of left-out `allOf` members (`allof-required`).
 * Without such keys the parent's list stays as it is, duplicates included, as in the original.
 */
function requiredKeys(schema: SchemaObject, presenceKeys: readonly string[]): readonly string[] {
  const own = requiredKeysOf(schema) ?? [];
  return presenceKeys.length === 0 ? own : [...new Set([...own, ...presenceKeys])];
}

/**
 * The `allOf` items. As in the original, an item that is no object is an error, a boolean too.
 */
function allOfItems(schema: SchemaObject): readonly Schema[] {
  return objectListAt<Schema>(schema, "allOf", EXPECTED.SCHEMA);
}

function composedType(schema: SchemaObject, request: SchemaRequest): IrType | null {
  let type: IrType | null = null;
  const { members, required } = allOfMembers(allOfItems(schema), request);
  const based = withRefBases(schema, members, request);
  const parts = inlineParts(schema, members, request);
  const core = coreType(schema, partRequest(parts, OWN_KEYWORDS_PART, based));
  const allOf = allOfTypes(members, requiredKeys(schema, required), parts, based);
  if (core !== null || allOf.length > 0) {
    const allOfType = allOf.length > 0 ? [intersectionOf(allOf)] : [];
    type = intersectionOf([...(core === null ? [] : [core]), ...allOfType]);
  }
  return variantsType(type, schema, request);
}

/** The composed type, with the `unevaluatedProperties` index signature when it applies. */
function combinedType(schema: SchemaObject, request: SchemaRequest): IrType | null {
  const type = composedType(schema, request);
  const unevaluated = unevaluatedPropertiesType(schema, type, request);
  if (unevaluated === null) {
    return type;
  }
  if (type === null) {
    return unevaluated;
  }
  // One flat intersection, so an `allOf` intersection is not printed in parentheses.
  const parts = type.kind === "intersection" ? type.types : [type];
  return intersectionOf([...parts, unevaluated]);
}

/**
 * The schema with composition: core type and `allOf` intersected, then `anyOf` and `oneOf`. Without
 * any of them: `Record<string, never>` (or `unknown` with `--empty-objects-unknown`) when `type` is
 * present, else `unknown`. `nullable: true` adds `null`, except to the shared `unknown`.
 */
export function compositionType(schema: SchemaObject, request: SchemaRequest): IrType {
  const { emptyObjectsUnknown } = request.context.options;
  const empty =
    "type" in schema
      ? irRecord(irKeyword("string"), emptyObjectsUnknown ? UNKNOWN_TYPE : irKeyword("never"))
      : UNKNOWN_TYPE;
  const type = combinedType(schema, request) ?? empty;
  return type !== UNKNOWN_TYPE && isCompositionNullable(schema) ? nullableOf([type]) : type;
}
