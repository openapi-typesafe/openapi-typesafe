import {
  allOfItem,
  allOfItemsOf,
  type BaseContext,
  followed,
  variantBases,
} from "./base-schemas.js";
import type { BasePart, BaseParts, BaseSchema } from "./base-types.js";
import type { BaseReadings } from "./schema-context.js";

/**
 * The schemas a place intersects (`SchemaRequest.baseSchemas`), as lists that places share. Each
 * schema of a deep `allOf` chain intersects all the schemas below it, so a flat list per place
 * would cost the square of the chain's length; the parts of a base read at a pointer are read once
 * per pass instead, and the list of a place holds them as one item.
 */

/** Empty readings for one pass (`SchemaContext.baseReadings`). */
export function createBaseReadings(): BaseReadings {
  return {
    nodes: new Map(),
    omittedProperties: new Map(),
    parts: new Map(),
    steps: new WeakMap(),
    decisions: new WeakMap(),
    variantGroups: new WeakMap(),
  };
}

/** No base: a schema the walk types at a place of its own. */
export const NO_BASE_SCHEMAS: BaseParts = { items: [], hasInline: false };

export function isBaseParts(part: BasePart): part is BaseParts {
  return "items" in part;
}

/**
 * Parts read when a place first needs them (`baseSchemasAt`). Below a deep chain most places list
 * no values and hold no schema that does, so reading their bases would only cost time.
 */
export class DeferredParts implements BaseParts {
  readonly hasInline: boolean;
  private readonly read: () => BaseParts;
  private parts: BaseParts | undefined;

  constructor(read: () => BaseParts, hasInline: boolean) {
    this.read = read;
    this.hasInline = hasInline;
  }

  get items(): readonly BasePart[] {
    this.parts ??= this.read();
    return this.parts.items;
  }
}

/** Whether a list is known to hold no part, without reading deferred parts. */
export function isKnownEmpty(list: BaseParts): boolean {
  return !(list instanceof DeferredParts) && list.items.length === 0;
}

function hasInlinePart(part: BasePart): boolean {
  return isBaseParts(part) ? part.hasInline : part.pointer === null;
}

/** The parts of several lists, in order; one list stays itself, so it keeps its readings. */
export function joinedParts(lists: readonly BaseParts[]): BaseParts {
  const items = lists.filter((list) => !isKnownEmpty(list));
  const [only] = items;
  if (items.length <= 1) {
    return only ?? NO_BASE_SCHEMAS;
  }
  return { items, hasInline: items.some(hasInlinePart) };
}

/** The parts of the list with each inline base mapped; lists without one stay as they are. */
export function mappedInlineParts(parts: BaseParts, map: (base: BaseSchema) => BaseSchema) {
  if (!parts.hasInline) {
    return parts;
  }
  const items = parts.items.map((part): BasePart => {
    if (isBaseParts(part)) {
      return mappedInlineParts(part, map);
    }
    return part.pointer === null ? map(part) : part;
  });
  return { items, hasInline: true };
}

/**
 * The bases of the list in order (a list met again is skipped whole); with `isInlineOnly`, only
 * the inline ones, and a list without one is not read.
 */
export function partsOf(parts: BaseParts, isInlineOnly: boolean): BaseSchema[] {
  const found: BaseSchema[] = [];
  const seen = new Set<BaseParts>();
  const visit = (list: BaseParts): void => {
    if (seen.has(list) || (isInlineOnly && !list.hasInline)) {
      return;
    }
    seen.add(list);
    for (const part of list.items) {
      if (isBaseParts(part)) {
        visit(part);
      } else if (!isInlineOnly || part.pointer === null) {
        found.push(part);
      }
    }
  };
  visit(parts);
  return found;
}

/**
 * The parts of a list that belong to a union variant (`BaseSchema.variant`), by variant and
 * holder (one `$ref` may be a variant of two unions), in order, read once per list. A list's
 * groups are joined from its lists' groups: each place below a deep `allOf` chain has a list of
 * its own around the shared ones, so walking all of it at each place would cost the square of
 * the chain's length.
 */
export function variantGroupsOf(
  parts: BaseParts,
  context: BaseContext,
): readonly (readonly BaseSchema[])[] {
  const memo = readings(context)?.variantGroups;
  const known = memo?.get(parts);
  if (known !== undefined) {
    return known;
  }
  const groups = new Map<string, BaseSchema[]>();
  for (const part of parts.items) {
    const bases = isBaseParts(part) ? variantGroupsOf(part, context).flat() : [part];
    for (const base of bases.filter(isGroupedVariant)) {
      addToGroup(groups, base);
    }
  }
  const found = [...groups.values()];
  memo?.set(parts, found);
  return found;
}

/** Add a variant part to its group once: a list two lists share gives its parts once. */
function addToGroup(groups: Map<string, BaseSchema[]>, base: BaseSchema): void {
  const key = JSON.stringify([base.holder, base.variant]);
  const group = groups.get(key) ?? [];
  if (!group.includes(base)) {
    groups.set(key, [...group, base]);
  }
}

/** Whether a base is a variant that decides as one: a variant of a whole union does not there. */
function isGroupedVariant(base: BaseSchema): boolean {
  return base.variant !== null && !base.isAlternative;
}

/** A list met while it is read: its stack depth, or `SKIPPED` once read and not shared. */
const SKIPPED = -1;

/**
 * One expansion (`expandedBases`): the schemas met so far (`metKey`), and how deep it is.
 */
interface Expansion {
  readonly context: BaseContext;
  readonly met: Map<string, number>;
  depth: number;
}

/**
 * The parts found for one base. `lowest` is the lowest stack depth of a schema left out because
 * the expansion met it already: parts that leave out a schema read outside them hold only in
 * this expansion, so they are not shared.
 */
interface Frame {
  readonly items: BasePart[];
  lowest: number;
}

/** The key of a base's parts: its pointer, and what it carries from the bases that hold it. */
function partsKey(base: BaseSchema): string {
  const { pointer, omitted, isInNullable, variant, holder } = base;
  return JSON.stringify([pointer, omitted, isInNullable, variant, holder]);
}

/**
 * The key of a schema met in one expansion: its pointer and the union variant it is read for. A
 * base two variants share is read for each of them, since each variant decides its own form.
 */
function metKey(base: BaseSchema): string {
  return JSON.stringify([base.pointer, base.variant, base.holder]);
}

function readings(context: BaseContext): BaseReadings | undefined {
  return context.baseReadings;
}

/**
 * Add the parts of a base that TypeScript intersects at its place: the base and its `allOf`
 * items, through `allOf` chains and `$ref`s. The parts of `$ref` items come first: the base types
 * its own keywords by the enum of the base it narrows, so the farthest base that declares a value
 * list is the one whose enum the place has. A schema met again in one expansion is left out: it
 * was read in full already or is still being read (a cycle), so a diamond or a cycle of `allOf`s
 * stays linear.
 */
function addPartsOf(base: BaseSchema, expansion: Expansion, frame: Frame): void {
  const own = followed(base, expansion.context);
  if (own === null) {
    return;
  }
  if (own.pointer === null) {
    addOwnParts(own, expansion, frame);
    return;
  }
  const key = partsKey(own);
  const shared = readings(expansion.context)?.parts.get(key);
  const met = expansion.met.get(metKey(own));
  if (shared !== undefined) {
    frame.items.push(shared);
  } else if (met !== undefined) {
    frame.lowest = Math.min(frame.lowest, met);
  } else {
    addReadParts(own, key, expansion, frame);
  }
}

/** Add the parts of a base read at a pointer, and share them where they hold at any place. */
function addReadParts(own: BaseSchema, key: string, expansion: Expansion, frame: Frame): void {
  const depth = expansion.depth;
  expansion.met.set(metKey(own), depth);
  expansion.depth += 1;
  const inner: Frame = { items: [], lowest: Number.POSITIVE_INFINITY };
  addOwnParts(own, expansion, inner);
  expansion.depth -= 1;
  expansion.met.set(metKey(own), SKIPPED);
  const parts: BaseParts = { items: inner.items, hasInline: false };
  // Only a schema read below this one (a cycle back to it) is left out: the parts always hold.
  if (inner.lowest >= depth) {
    readings(expansion.context)?.parts.set(key, parts);
  } else {
    frame.lowest = Math.min(frame.lowest, inner.lowest);
  }
  frame.items.push(parts);
}

/**
 * Add a base's own parts: its `$ref` items' parts, its `$ref` variants' parts, the base, then its
 * inline items' parts.
 */
function addOwnParts(own: BaseSchema, expansion: Expansion, frame: Frame): void {
  const inlineItems: BaseSchema[] = [];
  for (const [item, index] of allOfItemsOf(own.node, expansion.context)) {
    const part = allOfItem(own, item, index, expansion.context);
    if (part.isRef === true) {
      addPartsOf(part.base, expansion, frame);
    } else {
      inlineItems.push(part.base);
    }
  }
  for (const variant of variantBases(own, expansion.context)) {
    addPartsOf(variant, expansion, frame);
  }
  frame.items.push(own);
  for (const item of inlineItems) {
    addPartsOf(item, expansion, frame);
  }
}

/** The parts of each base (`addPartsOf`): what the place intersects. */
export function expandedBases(bases: readonly BaseSchema[], context: BaseContext): BaseParts {
  const expansion: Expansion = { context, met: new Map(), depth: 0 };
  const frame: Frame = { items: [], lowest: Number.POSITIVE_INFINITY };
  for (const base of bases) {
    addPartsOf(base, expansion, frame);
  }
  const [only] = frame.items;
  if (frame.items.length === 1 && only !== undefined && isBaseParts(only)) {
    return only;
  }
  return { items: frame.items, hasInline: frame.items.some(hasInlinePart) };
}
