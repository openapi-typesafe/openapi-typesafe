import type { WorkMeter } from "../../../domain/work-meter.js";
import { isBaseParts } from "./base-parts.js";
import type { BaseContext } from "./base-schemas.js";
import type { BaseParts, BaseSchema, VariantSegments } from "./base-types.js";

/**
 * The parts of a list that belong to a union variant (`BaseSchema.variant`), grouped by variant
 * and holder (one `$ref` may be a variant of two unions), in order. Each place below a deep
 * `allOf` chain has a list of its own around the shared lists, so a list keeps its variant parts
 * as segments that point to its lists' segments (`VariantSegments`), read once per list and never
 * copied: copying the groups below into each list would cost the square of the chain's length in
 * time and memory. A place reads its groups out of the segments it reaches.
 */

/** All variants, or only those of one holder's unions (`BaseSchema.holder`). */
export type HolderFilter = { readonly holder: string | null } | null;

/** The groups of a list: the parts of each variant, in the order the list meets them. */
export type VariantGroups = readonly (readonly BaseSchema[])[];

const NO_SEGMENTS: VariantSegments = { items: [] };

/** Whether a base is a variant that decides as one: a variant of a whole union does not there. */
function isGroupedVariant(base: BaseSchema, filter: HolderFilter): boolean {
  const isVariant = base.variant !== null && !base.isAlternative;
  return isVariant && (filter === null || base.holder === filter.holder);
}

/**
 * The segments of one list from its lists' segments: one alone is kept, not wrapped again, and
 * a segment two of its lists share is held once. So the lists of an `allOf` diamond over a union
 * share that union's segment instead of wrapping it once more at each level, which a place would
 * walk through level by level.
 */
function segmentsOf(
  parts: BaseParts,
  filter: HolderFilter,
  segmentsBelow: (list: BaseParts) => VariantSegments,
): VariantSegments {
  const items: (VariantSegments | BaseSchema)[] = [];
  const held = new Set<VariantSegments>();
  for (const part of parts.items) {
    if (isBaseParts(part)) {
      const below = segmentsBelow(part);
      if (below.items.length > 0 && !held.has(below)) {
        held.add(below);
        items.push(below);
      }
    } else if (isGroupedVariant(part, filter)) {
      items.push(part);
    }
  }
  const [only] = items;
  if (items.length === 1 && only !== undefined && "items" in only) {
    return only;
  }
  return items.length === 0 ? NO_SEGMENTS : { items };
}

/** The memo key of the unfiltered segments; no holder is a symbol. */
const ALL_VARIANTS = Symbol("allVariants");

/** The memo of one filter: segments per list, for the pass. */
function memoOf(filter: HolderFilter, context: BaseContext): WeakMap<BaseParts, VariantSegments> {
  const byFilter = context.baseReadings?.variantSegments;
  const key = filter === null ? ALL_VARIANTS : filter.holder;
  const known = byFilter?.get(key);
  if (known !== undefined) {
    return known;
  }
  const memo = new WeakMap<BaseParts, VariantSegments>();
  byFilter?.set(key, memo);
  return memo;
}

/**
 * The segments of a list, read bottom-up without recursion: the lists of a deep `allOf` chain
 * nest thousands deep, past the call stack.
 */
function variantSegmentsOf(
  parts: BaseParts,
  filter: HolderFilter,
  context: BaseContext,
): VariantSegments {
  const memo = memoOf(filter, context);
  const expanded = new Set<BaseParts>();
  const pending: BaseParts[] = [parts];
  while (pending.length > 0) {
    const list = pending.pop() as BaseParts;
    if (memo.has(list)) {
      continue;
    }
    if (expanded.has(list)) {
      memo.set(
        list,
        segmentsOf(list, filter, (below) => memo.get(below) ?? NO_SEGMENTS),
      );
      continue;
    }
    // Read again once the lists below it are read; they are pushed one by one, since a spread of
    // a very long list into a call throws a RangeError.
    context.workMeter?.add(list.items.length);
    expanded.add(list);
    pending.push(list);
    for (const part of list.items) {
      if (isBaseParts(part) && !memo.has(part)) {
        pending.push(part);
      }
    }
  }
  return memo.get(parts) ?? NO_SEGMENTS;
}

/** Add a variant part to its group once: segments two lists share give their parts once. */
function addToGroup(groups: Map<string, BaseSchema[]>, base: BaseSchema): void {
  const key = JSON.stringify([base.holder, base.variant]);
  const group = groups.get(key);
  if (group === undefined) {
    groups.set(key, [base]);
  } else if (!group.includes(base)) {
    group.push(base);
  }
}

/** The groups of the segments, in order; segments met again are skipped whole. */
function groupsIn(segments: VariantSegments, work: WorkMeter | undefined): VariantGroups {
  const groups = new Map<string, BaseSchema[]>();
  const seen = new Set<VariantSegments>();
  const pending: (VariantSegments | BaseSchema)[] = [segments];
  while (pending.length > 0) {
    const item = pending.pop() as VariantSegments | BaseSchema;
    work?.add(1);
    if (!("items" in item)) {
      addToGroup(groups, item);
    } else if (!seen.has(item)) {
      seen.add(item);
      for (let index = item.items.length - 1; index >= 0; index -= 1) {
        pending.push(item.items[index] as VariantSegments | BaseSchema);
      }
    }
  }
  return [...groups.values()];
}

/** The variant groups a place reaches through its list of bases, all or one holder's. */
export function variantGroupsOf(
  parts: BaseParts,
  context: BaseContext,
  filter: HolderFilter = null,
): VariantGroups {
  return groupsIn(variantSegmentsOf(parts, filter, context), context.workMeter);
}
