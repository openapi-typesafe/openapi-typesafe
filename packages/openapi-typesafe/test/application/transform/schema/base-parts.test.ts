import { describe, expect, it } from "vitest";
import {
  createBaseReadings,
  DeferredParts,
  isKnownEmpty,
  NO_BASE_SCHEMAS,
  partsOf,
  variantGroupsOf,
} from "../../../../src/application/transform/schema/base-parts.js";
import { baseSchemasAt } from "../../../../src/application/transform/schema/base-steps.js";
import type {
  BaseParts,
  BaseSchema,
} from "../../../../src/application/transform/schema/base-types.js";

/** Lists in a chain, each holding the one before it, as the places below an `allOf` chain have. */
const CHAIN_LISTS = 3000;

/**
 * The lists of `allOf` bases (`base-parts.ts`): a deferred list stays unread until a place needs
 * its parts, and a known empty list stays the shared empty one, so joins drop it.
 */

const baseAt = (pointer: string | null): BaseSchema => ({
  pointer,
  node: {},
  inline: null,
  omitted: [],
  isInNullable: false,
  variant: null,
  holder: null,
  isAlternative: false,
});

/** A context no read may touch: every key is a getter that fails. */
const UNREAD_CONTEXT = new Proxy(
  {},
  {
    get: () => {
      throw new Error("the context was read");
    },
  },
) as never;

describe("isKnownEmpty", () => {
  it("isKnownEmpty of a deferred list leaves it unread", () => {
    const deferred = new DeferredParts(() => {
      throw new Error("the list was read");
    }, false);

    expect(isKnownEmpty(deferred)).toBe(false);
  });

  it("isKnownEmpty of a list with no parts is true", () => {
    expect(isKnownEmpty({ items: [], hasInline: false })).toBe(true);
  });
});

describe("partsOf", () => {
  it("partsOf with isInlineOnly keeps only the inline bases", () => {
    const inline = baseAt(null);
    const parts = { items: [baseAt("#/components/schemas/Pet"), inline], hasInline: true };

    expect(partsOf(parts, true)).toEqual([inline]);
  });

  it("partsOf without isInlineOnly keeps every base in order", () => {
    const pet = baseAt("#/components/schemas/Pet");
    const inline = baseAt(null);

    expect(partsOf({ items: [pet, inline], hasInline: true }, false)).toEqual([pet, inline]);
  });
});

describe("baseSchemasAt", () => {
  it("baseSchemasAt below no bases is the shared empty list", () => {
    expect(baseSchemasAt(NO_BASE_SCHEMAS, ["properties", "mode"], UNREAD_CONTEXT)).toBe(
      NO_BASE_SCHEMAS,
    );
  });
});

describe("variantGroupsOf", () => {
  const variantAt = (pointer: string, variant: string): BaseSchema => ({
    ...baseAt(pointer),
    variant,
  });

  it("variantGroupsOf groups the variant parts by variant, in order", () => {
    const parts = {
      items: [baseAt("#/a"), variantAt("#/p", "P"), variantAt("#/q", "Q"), variantAt("#/r", "P")],
      hasInline: false,
    };

    const groups = variantGroupsOf(parts, { baseReadings: createBaseReadings() } as never);

    expect(groups.map((group) => group.map((base) => base.pointer))).toEqual([
      ["#/p", "#/r"],
      ["#/q"],
    ]);
  });

  it("variantGroupsOf keeps one variant of two holders in two groups", () => {
    const pet = { ...variantAt("#/p", "Cat"), holder: "#/Pet" };
    const animal = { ...variantAt("#/q", "Cat"), holder: "#/Animal" };
    const parts = { items: [pet, animal], hasInline: false };

    const groups = variantGroupsOf(parts, { baseReadings: createBaseReadings() } as never);

    expect(groups.map((group) => group.map((base) => base.pointer))).toEqual([["#/p"], ["#/q"]]);
  });

  it("variantGroupsOf leaves out the alternatives of a whole union", () => {
    const alternative = { ...variantAt("#/p", "P"), isAlternative: true };
    const parts = { items: [alternative, variantAt("#/q", "Q")], hasInline: false };

    const groups = variantGroupsOf(parts, { baseReadings: createBaseReadings() } as never);

    expect(groups.map((group) => group.map((base) => base.pointer))).toEqual([["#/q"]]);
  });

  it("variantGroupsOf of the lists of a chain reads each list's items once", () => {
    let reads = 0;
    const counted = (items: BaseParts["items"]): BaseParts => ({
      get items() {
        reads += 1;
        return items;
      },
      hasInline: false,
    });
    const chain = [counted([variantAt("#/p", "P")])];
    for (let index = 1; index < CHAIN_LISTS; index += 1) {
      chain.push(counted([chain[index - 1] as BaseParts, baseAt(`#/s${index}`)]));
    }
    const context = { baseReadings: createBaseReadings() } as never;

    const groups = chain.map((parts) => variantGroupsOf(parts, context));

    expect(groups.at(-1)?.map((group) => group.length)).toEqual([1]);
    expect(reads).toBe(CHAIN_LISTS);
  });

  it("variantGroupsOf gives the parts of a list two lists share once", () => {
    const shared = { items: [variantAt("#/p", "P")], hasInline: false };
    const parts = { items: [shared, { items: [shared], hasInline: false }], hasInline: false };

    const groups = variantGroupsOf(parts, { baseReadings: createBaseReadings() } as never);

    expect(groups.map((group) => group.map((base) => base.pointer))).toEqual([["#/p"]]);
  });

  it("variantGroupsOf reads each list once per pass", () => {
    const parts = { items: [variantAt("#/p", "P")], hasInline: false };
    const context = { baseReadings: createBaseReadings() } as never;

    expect(variantGroupsOf(parts, context)).toBe(variantGroupsOf(parts, context));
  });
});
