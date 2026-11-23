import { appendPointer } from "../../../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import { FIX } from "../../../domain/output-fixes.js";
import { pointerNode, refPointerOf } from "../ref-pointer/pointer-walk.js";
import type { BaseSchema } from "./base-types.js";
import { refWithSiblingsAsAllOf } from "./ref-siblings.js";
import type { ResolvedSchemaNode, SchemaContext } from "./schema-context.js";
import { isCompositionNullable, isTypedByValues } from "./value-schemas.js";

/** Each `$ref` is followed at most this often, so a cycle of `$ref`s ends. */
const MAX_REF_HOPS = 32;

/** What reading the bases needs: the document, the options, and the discriminators. */
export type BaseContext = Pick<
  SchemaContext,
  "refs" | "discriminators" | "options" | "baseReadings"
>;

/**
 * Whether the bases are read at all: only an `--enum` enum intersects with its own members only
 * (`baseValuesType`); unions of literals intersect as they should, so without `--enum` no base
 * changes a type and reading them would only cost time.
 */
export function isReadingBases(context: Pick<BaseContext, "options">): boolean {
  return context.options.enum;
}

export function isObjectNode(node: unknown): node is SchemaObject {
  return typeof node === "object" && node !== null && !Array.isArray(node);
}

function refOf(node: unknown): string | undefined {
  const ref = isObjectNode(node) ? (node as { readonly $ref?: unknown }).$ref : undefined;
  return typeof ref === "string" ? ref : undefined;
}

/**
 * Whether the type of a base admits `null` around everything in it: a schema that holds it, or
 * the base's own schema, prints `| null` around its composition (`compositionType`).
 */
export function isNullWrapped(base: BaseSchema): boolean {
  return base.isInNullable || (isObjectNode(base.node) && isCompositionNullable(base.node));
}

/**
 * The `$ref` of a node that the shape rules type by following it, as the generator prints it: not
 * one that `ref-siblings` types as an `allOf` next to its other keywords (`refSiblingItem`).
 */
function followedRefOf(node: unknown, context: BaseContext): string | undefined {
  const isShaped = isObjectNode(node) && refWithSiblingsAsAllOf(node, context.options) !== null;
  return isShaped ? undefined : refOf(node);
}

/**
 * The schema at `pointer` once its `$ref`s are followed, and where it is; null where the document
 * has no schema there, or the `$ref`s go round in a cycle.
 */
function followedNode(pointer: string, context: BaseContext): ResolvedSchemaNode | null {
  let current = pointer;
  for (let hop = 0; hop < MAX_REF_HOPS; hop += 1) {
    // The node as the document writes it: `resolve` follows a `$ref` at the end too.
    const pointerParts = refPointerOf(current);
    const node = pointerParts === null ? undefined : pointerNode(pointerParts, context.refs);
    if (node === undefined || node === null) {
      return null;
    }
    const ref = followedRefOf(node, context);
    if (ref === undefined) {
      return { pointer: current, node };
    }
    current = ref;
  }
  return null;
}

/** A value of `read`, once per key and pass (`SchemaContext.baseReadings`). */
function memoized<T>(memo: Map<string, T> | undefined, key: string, read: () => T): T {
  if (memo?.has(key) === true) {
    return memo.get(key) as T;
  }
  const value = read();
  memo?.set(key, value);
  return value;
}

function resolvedNode(pointer: string, context: BaseContext): ResolvedSchemaNode | null {
  const memo = context.baseReadings?.nodes;
  return memoized(memo, pointer, () => followedNode(pointer, context));
}

/** A discriminator owner's property is left out where an `allOf` names it (`allOfItemShape`). */
function omittedPropertyOf(ref: string, context: BaseContext): string | null {
  const memo = context.baseReadings?.omittedProperties;
  return memoized(memo, ref, () => context.discriminators.objectAt(ref)?.propertyName ?? null);
}

/**
 * A base with its `$ref` followed: a `$ref` is a schema typed at its own location. A base not
 * read yet (a `$ref` item: a pointer without a node) is read at its pointer.
 */
export function followed(base: BaseSchema, context: BaseContext): BaseSchema | null {
  const isUnread = base.pointer !== null && base.node === undefined;
  const ref = isUnread ? base.pointer : followedRefOf(base.node, context);
  if (ref === undefined || ref === null) {
    return base;
  }
  const resolved = resolvedNode(ref, context);
  if (resolved === null) {
    return null;
  }
  const { pointer, node } = resolved;
  const { omitted, isInNullable, isVariant } = base;
  return { pointer, node, inline: null, omitted, isInNullable, isVariant };
}

/** The `allOf` item at `index` of a base, which the base's type intersects. */
export function allOfItem(base: BaseSchema, item: unknown, index: number, context: BaseContext) {
  // An item is inside the base's `| null`, where it has one.
  const isInNullable = isNullWrapped(base);
  const ref = refOf(item);
  if (ref !== undefined) {
    const property = omittedPropertyOf(ref, context);
    const omitted = property === null ? base.omitted : [...base.omitted, property];
    const refBase: BaseSchema = {
      pointer: ref,
      node: undefined,
      inline: null,
      omitted,
      isInNullable,
      isVariant: base.isVariant,
    };
    return { base: refBase, isRef: true };
  }
  const pointer = base.pointer === null ? null : appendPointer(base.pointer, ["allOf", index]);
  const { inline, omitted, isVariant } = base;
  return { base: { pointer, node: item, inline, omitted, isInNullable, isVariant } };
}

/**
 * The keywords that give a node a type next to its unions (`coreType`, `allOf`). Without them the
 * union is the node's whole type, whose variants are the alternatives of a value
 * (`alternativesOf`), not parts intersected with it.
 */
const INTERSECTED_KEYWORDS = [
  "type",
  "properties",
  "additionalProperties",
  "patternProperties",
  "unevaluatedProperties",
  "allOf",
] as const;

/**
 * The `$ref` variants of the unions that a node's type intersects with its own keywords and
 * `allOf` (`variantsType`): `oneOf`, and `anyOf` where `anyof-properties` intersects it (for a
 * `type` list, in each listed type). None where a value rule types the node, or nothing is
 * intersected with the union.
 */
export function intersectedVariantRefs(
  node: unknown,
  context: Pick<BaseContext, "options">,
): string[] {
  const isIntersected =
    isObjectNode(node) && INTERSECTED_KEYWORDS.some((keyword) => node[keyword] !== undefined);
  if (!isIntersected || isTypedByValues(node)) {
    return [];
  }
  const anyOf = context.options.fixes.has(FIX.ANYOF_PROPERTIES) ? (node.anyOf ?? []) : [];
  return [...anyOf, ...(node.oneOf ?? [])].flatMap((variant) => refOf(variant) ?? []);
}

/** A `$ref` variant of a base (`intersectedVariantRefs`), inside the base's `| null`. */
export function variantRefBase(base: BaseSchema, ref: string): BaseSchema {
  const isInNullable = isNullWrapped(base);
  return {
    pointer: ref,
    node: undefined,
    inline: null,
    omitted: base.omitted,
    isInNullable,
    isVariant: true,
  };
}

/**
 * The `allOf` items the generator types for a node: none where a value rule types it (`const`,
 * `enum`), which ignores them; with `ref-siblings`, the node's `$ref` as the first one.
 */
export function allOfItemsOf(node: unknown, context: BaseContext): readonly [unknown, number][] {
  if (!isObjectNode(node) || isTypedByValues(node)) {
    return [];
  }
  const items = (Array.isArray(node.allOf) ? node.allOf : []).map(
    (item: unknown, index: number): [unknown, number] => [item, index],
  );
  const shapedRef = followedRefOf(node, context) === undefined ? refOf(node) : undefined;
  // The index of an item is its place in the document's `allOf`; a `$ref` item needs none.
  return shapedRef === undefined ? items : [[{ $ref: shapedRef }, -1], ...items];
}
