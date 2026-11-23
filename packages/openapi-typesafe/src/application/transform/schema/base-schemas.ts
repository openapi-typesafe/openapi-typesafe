import { appendPointer } from "../../../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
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
  const { omitted, isInNullable } = base;
  return { pointer, node, inline: null, omitted, isInNullable };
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
    };
    return { base: refBase, isRef: true };
  }
  const pointer = base.pointer === null ? null : appendPointer(base.pointer, ["allOf", index]);
  const { inline, omitted } = base;
  return { base: { pointer, node: item, inline, omitted, isInNullable } };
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
