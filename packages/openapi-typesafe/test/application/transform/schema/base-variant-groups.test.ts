import { describe, expect, it } from "vitest";
import { createBaseReadings } from "../../../../src/application/transform/schema/base-parts.js";
import type {
  BaseParts,
  BaseSchema,
} from "../../../../src/application/transform/schema/base-types.js";
import { variantGroupsOf } from "../../../../src/application/transform/schema/base-variant-groups.js";
import {
  CountingWorkMeter,
  LINEAR_GROWTH_LIMIT,
  stepGrowth,
} from "../../../fakes/counting-work-meter.js";

/**
 * The union variant groups of a list of `allOf` bases (`base-variant-groups.ts`): each list is
 * read once per pass, and a list keeps the variants of the lists below it by reference.
 */

/** Lists in a chain, each holding the one before it, as the places below an `allOf` chain have. */
const CHAIN_LISTS = 3000;
/** Each list is read once to find its unread lists and once to read its segments. */
const READS_PER_LIST = 2;

const baseAt = (pointer: string): BaseSchema => ({
  pointer,
  node: {},
  inline: null,
  omitted: [],
  isInNullable: false,
  variant: null,
  holder: null,
  isAlternative: false,
});

const variantAt = (pointer: string, variant: string, holder: string | null = null) => ({
  ...baseAt(pointer),
  variant,
  holder,
});

/**
 * The levels of the smaller list diamond; the larger has four times as many. Small, since a walk
 * that met each shared list once per path would take 2^levels steps.
 */
const DIAMOND_LEVELS = 4;

const pointersOf = (groups: readonly (readonly BaseSchema[])[]) =>
  groups.map((group) => group.map((base) => base.pointer));

const passContext = () => ({ baseReadings: createBaseReadings() }) as never;

/** A list whose items count each read of them. */
function countedList(items: BaseParts["items"], reads: { count: number }): BaseParts {
  return {
    get items() {
      reads.count += 1;
      return items;
    },
    hasInline: false,
  };
}

/** A chain of lists, each holding the one before and the parts of its level. */
function chainOf(levelParts: (index: number) => BaseSchema[], reads: { count: number }) {
  const chain = [countedList(levelParts(0), reads)];
  for (let index = 1; index < CHAIN_LISTS; index += 1) {
    chain.push(countedList([chain[index - 1] as BaseParts, ...levelParts(index)], reads));
  }
  return chain;
}

/**
 * A diamond of lists: each level two lists that both hold both lists of the level below, and a
 * variant of their own, so the two differ and the lists below are reached on many paths.
 */
function diamondTop(levels: number): BaseParts {
  let below: BaseParts[] = [];
  for (let level = 0; level < levels; level += 1) {
    below = ["A", "B"].map((side) => ({
      items: [...below, variantAt(`#/${side}${level}`, `${side}${level}`)],
      hasInline: false,
    }));
  }
  return { items: below, hasInline: false };
}

describe("variantGroupsOf", () => {
  it("variantGroupsOf reads a diamond of lists in steps linear in its levels", async () => {
    const run = (levels: number, meter: CountingWorkMeter) =>
      variantGroupsOf(diamondTop(levels), {
        baseReadings: createBaseReadings(),
        workMeter: meter,
      } as never);

    const { growth } = await stepGrowth(run, DIAMOND_LEVELS);

    expect(growth).toBeLessThan(LINEAR_GROWTH_LIMIT);
    expect(pointersOf(run(DIAMOND_LEVELS, new CountingWorkMeter()))).toHaveLength(
      DIAMOND_LEVELS * 2,
    );
  });

  it("variantGroupsOf groups the variant parts by variant, in order", () => {
    const items = [baseAt("#/a"), variantAt("#/p", "P"), variantAt("#/q", "Q")];
    const parts = { items: [...items, variantAt("#/r", "P")], hasInline: false };

    const groups = variantGroupsOf(parts, passContext());

    expect(pointersOf(groups)).toEqual([["#/p", "#/r"], ["#/q"]]);
  });

  it("variantGroupsOf keeps one variant of two holders in two groups", () => {
    const parts = {
      items: [variantAt("#/p", "Cat", "#/Pet"), variantAt("#/q", "Cat", "#/Animal")],
      hasInline: false,
    };

    const groups = variantGroupsOf(parts, passContext());

    expect(pointersOf(groups)).toEqual([["#/p"], ["#/q"]]);
  });

  it("variantGroupsOf leaves out the alternatives of a whole union", () => {
    const alternative = { ...variantAt("#/p", "P"), isAlternative: true };
    const parts = { items: [alternative, variantAt("#/q", "Q")], hasInline: false };

    const groups = variantGroupsOf(parts, passContext());

    expect(pointersOf(groups)).toEqual([["#/q"]]);
  });

  it("variantGroupsOf with a holder keeps only that holder's variants, in order", () => {
    const inner = { items: [variantAt("#/q", "Q", "#/Pet")], hasInline: false };
    const items = [variantAt("#/p", "P", "#/Pet"), variantAt("#/o", "O", "#/Animal"), inner];

    const groups = variantGroupsOf({ items, hasInline: false }, passContext(), {
      holder: "#/Pet",
    });

    expect(pointersOf(groups)).toEqual([["#/p"], ["#/q"]]);
  });

  it("variantGroupsOf gives the parts of a list two lists share once", () => {
    const shared = { items: [variantAt("#/p", "P")], hasInline: false };
    const parts = { items: [shared, { items: [shared], hasInline: false }], hasInline: false };

    const groups = variantGroupsOf(parts, passContext());

    expect(pointersOf(groups)).toEqual([["#/p"]]);
  });

  it("variantGroupsOf gives one variant met in two lists once", () => {
    const variant = variantAt("#/p", "P");
    const parts = {
      items: [
        { items: [variant], hasInline: false },
        { items: [variant], hasInline: false },
      ],
      hasInline: false,
    };

    const groups = variantGroupsOf(parts, passContext());

    expect(pointersOf(groups)).toEqual([["#/p"]]);
  });

  it("variantGroupsOf of each list of a chain reads each list at most twice", () => {
    const reads = { count: 0 };
    const chain = chainOf((index) => [index === 0 ? variantAt("#/p", "P") : baseAt("#/s")], reads);
    const context = passContext();

    const groups = chain.map((parts) => variantGroupsOf(parts, context));

    expect(groups.at(-1)?.map((group) => group.length)).toEqual([1]);
    expect(reads.count).toBeLessThanOrEqual(READS_PER_LIST * CHAIN_LISTS);
  });

  it("variantGroupsOf of a chain read from its top reads each list at most twice", () => {
    const reads = { count: 0 };
    const chain = chainOf((index) => [variantAt(`#/v${index}`, `V${index}`)], reads);

    const groups = variantGroupsOf(chain.at(-1) as BaseParts, passContext());

    expect(groups).toHaveLength(CHAIN_LISTS);
    expect(reads.count).toBeLessThanOrEqual(READS_PER_LIST * CHAIN_LISTS);
  });

  it("variantGroupsOf of one holder at each list of a union chain reads each list at most twice", () => {
    const reads = { count: 0 };
    const chain = chainOf((index) => [variantAt(`#/v${index}`, "V", `#/S${index}`)], reads);
    const context = passContext();

    const groups = chain.map((parts) => variantGroupsOf(parts, context, { holder: "#/S0" }));

    expect(groups.every((found) => found.length === 1)).toBe(true);
    expect(reads.count).toBeLessThanOrEqual(READS_PER_LIST * CHAIN_LISTS);
  });
});
