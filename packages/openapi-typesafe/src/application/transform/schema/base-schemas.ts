import { appendPointer } from "../../../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import { pointerNode, refPointerOf } from "../ref-pointer/pointer-walk.js";
import { refWithSiblingsAsAllOf } from "./ref-siblings.js";
import type { ResolvedSchemaNode, SchemaContext } from "./schema-context.js";
import { isTypedByValues } from "./value-schemas.js";

/**
 * Where an inline schema is typed: the location path and the slot there
 * (`SchemaRequest.sharedSlot`), which name its `--enum` enum. `isLater` says whether it is a part
 * of the `allOf` after the one typed with it (`inlineParts`): of two enums of one place, only the
 * earlier part's takes the other's members, so the two never take each other's.
 */
export interface InlineLocation {
  readonly path: string | undefined;
  readonly slot: string;
  readonly isLater: boolean;
}

/**
 * A schema that TypeScript intersects with another one at that schema's place
 * (`Pet & { mode?: CatMode }`). Either it is typed at a location of its own, which the place
 * cannot change: `pointer` is that schema in the document, with every `$ref` on the way followed
 * (a `$ref` item's schema, or a part of it). Or it is typed inline at the same location and slot
 * as the schema (`inline`, `pointer` null): the own keywords next to an `allOf`, or another inline
 * item of it. `omitted` are the property keys the type leaves out of the schema (`Omit<Pet,
 * "kind">` for a discriminator), at its own level only. `route` are the targets of the `$ref`s
 * crossed on the way to it: the printed type of the schema is part of theirs, so a callback that
 * replaces one of them replaces it too (`BaseEnumChoice`).
 */
export interface BaseSchema {
  readonly pointer: string | null;
  readonly node: unknown;
  readonly inline: InlineLocation | null;
  readonly omitted: readonly string[];
  readonly route: Route | null;
}

/**
 * The targets of the `$ref`s crossed to reach a base, the last one first; null for none. A list
 * of shared links, since every step of a deep `allOf` chain adds one.
 */
export interface Route {
  readonly pointer: string;
  readonly previous: Route | null;
}

/** The route with more `$ref` targets crossed after it, in order. */
export function routeThrough(route: Route | null, pointers: readonly string[]): Route | null {
  return pointers.reduce<Route | null>((previous, pointer) => ({ pointer, previous }), route);
}

/** The pointers of a route, the first one crossed first. */
export function routePointers(route: Route | null): string[] {
  const pointers: string[] = [];
  for (let stop = route; stop !== null; stop = stop.previous) {
    pointers.unshift(stop.pointer);
  }
  return pointers;
}

/** No base: a schema the walk types at a place of its own. */
export const NO_BASE_SCHEMAS: readonly BaseSchema[] = [];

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

function isObjectNode(node: unknown): node is SchemaObject {
  return typeof node === "object" && node !== null && !Array.isArray(node);
}

function refOf(node: unknown): string | undefined {
  const ref = isObjectNode(node) ? (node as { readonly $ref?: unknown }).$ref : undefined;
  return typeof ref === "string" ? ref : undefined;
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
  const hops: string[] = [];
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
      return { pointer: current, node, hops };
    }
    hops.push(ref);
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
function followed(base: BaseSchema, context: BaseContext): BaseSchema | null {
  const isUnread = base.pointer !== null && base.node === undefined;
  const ref = isUnread ? base.pointer : followedRefOf(base.node, context);
  if (ref === undefined || ref === null) {
    return base;
  }
  const resolved = resolvedNode(ref, context);
  if (resolved === null) {
    return null;
  }
  // A property that is a `$ref` holds its target's type: a callback may replace either.
  const holder = base.pointer === null ? [] : [base.pointer];
  const crossed = isUnread ? resolved.hops : [...holder, ref, ...resolved.hops];
  const route = routeThrough(base.route, crossed);
  const { pointer, node } = resolved;
  return { pointer, node, inline: null, omitted: base.omitted, route };
}

/** The `allOf` item at `index` of a base, which the base's type intersects. */
function allOfItem(base: BaseSchema, item: unknown, index: number, context: BaseContext) {
  const ref = refOf(item);
  if (ref !== undefined) {
    const property = omittedPropertyOf(ref, context);
    const omitted = property === null ? base.omitted : [...base.omitted, property];
    const route = routeThrough(base.route, [ref]);
    const refBase: BaseSchema = { pointer: ref, node: undefined, inline: null, omitted, route };
    return { base: refBase, isRef: true };
  }
  const pointer = base.pointer === null ? null : appendPointer(base.pointer, ["allOf", index]);
  const { inline, omitted, route } = base;
  return { base: { pointer, node: item, inline, omitted, route } };
}

/**
 * The `allOf` items the generator types for a node: none where a value rule types it (`const`,
 * `enum`), which ignores them; with `ref-siblings`, the node's `$ref` as the first one.
 */
function allOfItemsOf(node: unknown, context: BaseContext): readonly [unknown, number][] {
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

/** One expansion of bases (`expandedBases`): the parts found so far, and the schemas read. */
interface Expansion {
  readonly context: BaseContext;
  readonly parts: BaseSchema[];
  readonly visited: Set<string>;
}

/**
 * Add the parts of a base that TypeScript intersects at its place: the base and its `allOf`
 * items, through `allOf` chains and `$ref`s. The parts of `$ref` items come first: the base types
 * its own keywords by the enum of the base it narrows, so the farthest base that declares a value
 * list is the one whose enum the place has. Each schema is read once per expansion: one met
 * again was read in full already or is still being read (a cycle), and either way repeating it
 * would only add parts that are there already, so a diamond or a cycle of `allOf`s stays linear.
 */
function addPartsOf(base: BaseSchema, expansion: Expansion): void {
  const { context, parts, visited } = expansion;
  const own = followed(base, context);
  if (own === null || (own.pointer !== null && visited.has(own.pointer))) {
    return;
  }
  if (own.pointer !== null) {
    visited.add(own.pointer);
  }
  const inlineItems: BaseSchema[] = [];
  for (const [item, index] of allOfItemsOf(own.node, context)) {
    const part = allOfItem(own, item, index, context);
    if (part.isRef === true) {
      addPartsOf(part.base, expansion);
    } else {
      inlineItems.push(part.base);
    }
  }
  parts.push(own);
  for (const item of inlineItems) {
    addPartsOf(item, expansion);
  }
}

/** The parts of each base (`addPartsOf`), each schema once: what the place intersects. */
export function expandedBases(
  bases: readonly BaseSchema[],
  context: BaseContext,
): readonly BaseSchema[] {
  const expansion: Expansion = { context, parts: [], visited: new Set() };
  for (const base of bases) {
    addPartsOf(base, expansion);
  }
  return expansion.parts;
}
