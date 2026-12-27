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
export const LOCATION_RANK: InlineRank = [];

/** The index of the own keywords among the parts of an `allOf`; item `index` is `index + 1`. */
export const OWN_KEYWORDS_RANK = 0;

/** The index of a schema's union variants, after its own keywords and every `allOf` item. */
export const UNION_RANK = Number.MAX_SAFE_INTEGER;

/** The rank of a schema's part at `index`, below the schema's own rank. */
export function rankBelow(rank: InlineRank, index: number): InlineRank {
  return [...rank, index];
}

/**
 * Negative where `first` comes before `second`, positive after; a schema comes before its parts.
 */
export function compareRanks(first: InlineRank, second: InlineRank): number {
  const length = Math.min(first.length, second.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (first[index] as number) - (second[index] as number);
    if (difference !== 0) {
      return difference;
    }
  }
  return first.length - second.length;
}

/** Whether an inline base comes after the schema at `rank`; a base at a pointer has no rank. */
export function isLaterThan(base: BaseSchema, rank: InlineRank): boolean {
  return base.inline !== null && compareRanks(base.inline.rank, rank) > 0;
}
