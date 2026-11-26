import { createBaseReadings } from "../../src/application/transform/schema/base-parts.js";
import type { BaseParts, BaseSchema } from "../../src/application/transform/schema/base-types.js";
import { type VariantGroups, variantGroupsOf } from "../../src/application/transform/schema/base-variant-groups.js";

/**
 * Lists of `allOf` bases for the unit tests of `base-variant-groups.ts`, and a diamond of them
 * whose reading must grow in line with its levels.
 */

export const baseAt = (pointer: string): BaseSchema => ({
  pointer,
  node: {},
  inline: null,
  omitted: [],
  isInNullable: false,
  variant: null,
  holder: null,
  isAlternative: false,
});

export const variantAt = (pointer: string, variant: string, holder: string | null = null) => ({
  ...baseAt(pointer),
  variant,
  holder,
});

/**
 * A diamond of lists: each level two lists that both hold both lists of the level below, and a
 * variant of their own, so the two differ and the lists below are reached on many paths.
 */
export function diamondTop(levels: number): BaseParts {
  let below: BaseParts[] = [];
  for (let level = 0; level < levels; level += 1) {
    below = ["A", "B"].map((side) => ({
      items: [...below, variantAt(`#/${side}${level}`, `${side}${level}`)],
      hasInline: false,
    }));
  }
  return { items: below, hasInline: false };
}

/** The variant groups of a diamond of `size` levels, read in a pass of their own. */
export const diamondGroups = (size: number): VariantGroups =>
  variantGroupsOf(diamondTop(size), { baseReadings: createBaseReadings() } as never);
