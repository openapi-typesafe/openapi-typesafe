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
    alternatives: new WeakMap(),
    fixedBases: new WeakMap(),
    decisions: new WeakMap(),
    inlineLists: new WeakMap(),
    endingInlineCandidates: new WeakMap(),
    inlineCandidates: new WeakMap(),
    variantSegments: new Map(),
  };
}

/** No base: a schema the walk types at a place of its own. */
export const NO_BASE_SCHEMAS: BaseParts = { items: [], hasInline: false };

export function isBaseParts(part: BasePart): part is BaseParts {
  return "items" in part;
}

/** Parts that are read, or listed, only when a place needs them. */
export abstract class UnreadParts implements BaseParts {
  abstract readonly items: readonly BasePart[];
  abstract readonly hasInline: boolean;
}

/**
 * Parts read when a place first needs them (`baseSchemasAt`). Below a deep chain most places list
 * no values and hold no schema that does, so reading their bases would only cost time.
 */
export class DeferredParts extends UnreadParts {
  readonly hasInline: boolean;
  private readonly read: () => BaseParts;
  private parts: BaseParts | undefined;

  constructor(read: () => BaseParts, hasInline: boolean) {
    super();
    this.read = read;
    this.hasInline = hasInline;
  }

  get items(): readonly BasePart[] {
    return this.list.items;
  }

  /** The list read, which shares its readings with the other places that reach it. */
  get list(): BaseParts {
    this.parts ??= this.read();
    return this.parts;
  }
}

/** Whether a list is known to hold no part, without reading its parts. */
export function isKnownEmpty(list: BaseParts): boolean {
  return !(list instanceof UnreadParts) && list.items.length === 0;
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
