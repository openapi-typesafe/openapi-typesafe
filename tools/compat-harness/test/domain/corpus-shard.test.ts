import { describe, expect, it } from "vitest";
import {
  assignShards,
  type CorpusShard,
  parseCorpusShard,
  selectShard,
} from "../../src/domain/corpus-shard.ts";

function shardsOf(count: number): CorpusShard[] {
  return Array.from({ length: count }, (_, position) => ({ index: position + 1, count }));
}

const unweighted = (): number => 1;

describe("parseCorpusShard", () => {
  it("parseCorpusShard reads <index>/<count>", () => {
    expect(parseCorpusShard("3/16")).toEqual({ index: 3, count: 16 });
    expect(parseCorpusShard("1/1")).toEqual({ index: 1, count: 1 });
  });

  it.each(["0/4", "5/4", "1/0", "1", "a/b", "1/2/3", " 1/2", "01/2"])(
    "parseCorpusShard with %s returns undefined",
    (text) => {
      expect(parseCorpusShard(text)).toBeUndefined();
    },
  );
});

describe("assignShards", () => {
  it("assignShards with equal weights deals the items out in turn", () => {
    expect(assignShards([1, 1, 1, 1, 1], 2)).toEqual([1, 2, 1, 2, 1]);
  });

  it("assignShards gives the heaviest item a shard of its own share and fills the others", () => {
    expect(assignShards([1, 1, 6, 1, 1, 2, 1, 1], 2)).toEqual([2, 2, 1, 2, 2, 2, 1, 2]);
  });

  it("assignShards gives each item to the lightest shard so far, the lower index on a tie", () => {
    expect(assignShards([3, 2, 2, 1], 3)).toEqual([1, 2, 3, 2]);
  });

  it("assignShards with more shards than items leaves the last shards empty", () => {
    expect(assignShards([5, 7], 4)).toEqual([2, 1]);
  });
});

describe("selectShard", () => {
  it("selectShard takes the shard's items in input order with their positions", () => {
    const items = ["a", "b", "c", "d", "e"];

    expect(shardsOf(2).map((shard) => selectShard(items, shard, unweighted))).toEqual([
      [
        { item: "a", position: 0 },
        { item: "c", position: 2 },
        { item: "e", position: 4 },
      ],
      [
        { item: "b", position: 1 },
        { item: "d", position: 3 },
      ],
    ]);
  });

  it("selectShard deals the items out by their weights", () => {
    const weights: Record<string, number> = { a: 1, big: 4, c: 1, d: 1, e: 1 };

    const shards = shardsOf(2).map((shard) =>
      selectShard(Object.keys(weights), shard, (item) => weights[item] ?? 0).map(
        ({ item }) => item,
      ),
    );

    expect(shards).toEqual([["big"], ["a", "c", "d", "e"]]);
  });

  it("selectShard gives every item to exactly one shard", () => {
    const items = Array.from({ length: 23 }, (_, position) => `entry-${position}`);

    const selected = shardsOf(5).flatMap((shard) =>
      selectShard(items, shard, (item) => item.length).map(({ item }) => item),
    );

    expect([...selected].sort()).toEqual([...items].sort());
  });
});
