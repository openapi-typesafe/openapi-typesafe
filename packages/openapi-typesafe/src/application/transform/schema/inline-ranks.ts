import type { BaseSchema, InlineRank } from "./base-types.js";

/**
 * Where an inline schema is among the schemas TypeScript intersects at one location
 * (`InlineLocation.rank`), in the order the generator types them: the parts of an `allOf` in
 * order (the own keywords, then each inline item), the parts of an inline item below the item's
 * own index, and the variants of a union after every part of the schema that holds it. A place
 * types its values by the enum of a later part (`isInlineTarget`), so this order decides which of
 * two inline enums prints.
 */

/** The rank of the location's own schema, before any part of it. */
export const LOCATION_RANK: InlineRank = { parent: null, index: 0, depth: 0 };

/** The index of the own keywords among the parts of an `allOf`; item `index` is `index + 1`. */
export const OWN_KEYWORDS_RANK = 0;

/** The index of a schema's union variants, after its own keywords and every `allOf` item. */
export const UNION_RANK = Number.MAX_SAFE_INTEGER;

/** The rank of a schema's part at `index`, below the schema's own rank. */
export function rankBelow(rank: InlineRank, index: number): InlineRank {
  return { parent: rank, index, depth: rank.depth + 1 };
}

/** The rank at a depth on the way from the location's own schema to `rank`. */
function rankAt(rank: InlineRank, depth: number): InlineRank {
  let at = rank;
  while (at.depth > depth && at.parent !== null) {
    at = at.parent;
  }
  return at;
}

/**
 * Negative where `first` comes before `second`, positive after; a schema comes before its parts.
 * The first index that differs decides, which is the last one met from the ends up.
 */
export function compareRanks(first: InlineRank, second: InlineRank): number {
  const depth = Math.min(first.depth, second.depth);
  let left: InlineRank | null = rankAt(first, depth);
  let right: InlineRank | null = rankAt(second, depth);
  let difference = first.depth - second.depth;
  while (left !== right && left !== null && right !== null) {
    difference = left.index === right.index ? difference : left.index - right.index;
    left = left.parent;
    right = right.parent;
  }
  return difference;
}

/** The indexes of a rank as text: equal ranks have equal texts. */
export function rankText(rank: InlineRank): string {
  const indexes: number[] = [];
  for (let at: InlineRank | null = rank; at !== null; at = at.parent) {
    indexes.push(at.index);
  }
  return indexes.join(",");
}

/** Whether an inline base comes after the schema at `rank`; a base at a pointer has no rank. */
export function isLaterThan(base: BaseSchema, rank: InlineRank): boolean {
  return base.inline !== null && compareRanks(base.inline.rank, rank) > 0;
}
