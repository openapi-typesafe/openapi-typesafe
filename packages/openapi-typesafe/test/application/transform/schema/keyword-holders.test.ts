import { describe, expect, it } from "vitest";
import type {
  BaseParts,
  BaseSchema,
} from "../../../../src/application/transform/schema/base-types.js";
import { KeywordHolders } from "../../../../src/application/transform/schema/keyword-holders.js";

const baseOf = (node: unknown): BaseSchema => ({
  pointer: "#/components/schemas/Part",
  node,
  inline: null,
  omitted: [],
  isInNullable: false,
  variant: null,
  holder: null,
  isAlternative: false,
});

const listOf = (...items: BaseParts["items"]): BaseParts => ({ items, hasInline: false });

describe("KeywordHolders", () => {
  it("holding lists the parts in their order, also those that share a list with an earlier part", () => {
    const shared = listOf(baseOf({ properties: { a: { enum: ["x"] } } }));
    const own = listOf(baseOf({ properties: { a: { enum: ["x", "y"] } } }));
    const lists = [listOf(shared), listOf(shared), own];

    const holders = new KeywordHolders(lists.map((list, index) => ({ index, list })));

    expect(holders.holding(["properties", "a"]).map(({ index }) => index)).toEqual([0, 1, 2]);
  });

  it("holding finds no part for a key that only Object.prototype has", () => {
    const list = listOf(baseOf({ properties: { a: {} } }));

    const holders = new KeywordHolders([{ index: 0, list }]);

    expect(holders.holding(["properties", "constructor"])).toEqual([]);
    expect(holders.holding(["constructor"])).toEqual([]);
  });
});
