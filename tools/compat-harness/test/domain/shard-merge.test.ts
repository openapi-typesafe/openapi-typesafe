import { describe, expect, it } from "vitest";
import { type CorpusShard, selectShard } from "../../src/domain/corpus-shard.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";
import {
  mergeEntryPositions,
  mergeShardCases,
  type ShardCase,
  ShardFileCoverage,
  type StoredShard,
} from "../../src/domain/shard-merge.ts";

const shardsError = expect.objectContaining({ code: HarnessErrorCode.ShardsInvalid });
const ENTRY_IDS = Array.from({ length: 10 }, (_, position) => `entry-${position}`);
const POSITIONS = new Map(ENTRY_IDS.map((entryId, position) => [entryId, position]));
const EVERY = ShardFileCoverage.EveryEntry;
const SOME = ShardFileCoverage.SomeEntries;

/** The cases one unsharded run stores: option set by option set, entries in selection order. */
function casesOf(optionSetIds: readonly string[], entryIds: readonly string[]): ShardCase[] {
  return optionSetIds.flatMap((optionSetId) =>
    entryIds.map((entryId) => ({ optionSetId, entryId })),
  );
}

function shardsOf(count: number): CorpusShard[] {
  return Array.from({ length: count }, (_, position) => ({ index: position + 1, count }));
}

describe("mergeEntryPositions", () => {
  const descriptor = (index: number, entryPositions: Record<string, number>) => ({
    index,
    count: 2,
    entryPositions,
  });

  it("mergeEntryPositions collects the position of every entry of every shard", () => {
    const positions = mergeEntryPositions([descriptor(1, { b: 1 }), descriptor(2, { a: 0 })]);

    expect([...positions]).toEqual([
      ["b", 1],
      ["a", 0],
    ]);
  });

  it("mergeEntryPositions checks positions as numbers, so 10 follows 9", () => {
    const entryIds = Array.from({ length: 11 }, (_unused, position) => `e${position}`);
    const positionsOf = (ids: readonly string[]) =>
      Object.fromEntries(ids.map((entryId) => [entryId, entryIds.indexOf(entryId)]));

    const positions = mergeEntryPositions([
      descriptor(1, positionsOf(entryIds.slice(0, 5))),
      descriptor(2, positionsOf(entryIds.slice(5))),
    ]);

    expect(positions.size).toBe(11);
  });

  it("mergeEntryPositions with an entry in two shards throws SHARDS_INVALID", () => {
    const descriptors = [descriptor(1, { a: 0 }), descriptor(2, { a: 1 })];

    expect(() => mergeEntryPositions(descriptors)).toThrow(/Entry a is in more than one shard/);
  });

  it.each([
    ["a missing position", { a: 0, b: 2 }],
    ["a position twice", { a: 0, b: 0 }],
    ["positions that do not start at 0", { a: 1, b: 2 }],
  ])("mergeEntryPositions with %s throws SHARDS_INVALID", (_name, entryPositions) => {
    expect(() => mergeEntryPositions([descriptor(1, entryPositions)])).toThrow(shardsError);
  });
});

/** A shard that holds `entryIds`, with the positions of the whole selection. */
function storedShard<Case extends ShardCase>(
  index: number,
  entryIds: readonly string[],
  cases: readonly Case[],
): StoredShard<Case> {
  const entryPositions = Object.fromEntries(
    entryIds.map((entryId) => [entryId, POSITIONS.get(entryId) ?? -1]),
  );
  return { descriptor: { index, count: 2, entryPositions }, cases };
}

describe("mergeShardCases", () => {
  it.each([1, 2, 3, 7, 12])(
    "mergeShardCases of %i weighted shards restores the unsharded order",
    (count) => {
      const optionSetIds = ["default", "enum", "immutable"];
      const expected = casesOf(optionSetIds, ENTRY_IDS);
      const shards = shardsOf(count).map((shard) => {
        const selected = selectShard(ENTRY_IDS, shard, (entryId) => entryId.length + count);
        const entryIds = selected.map(({ item }) => item);
        return storedShard(shard.index, entryIds, casesOf(optionSetIds, entryIds));
      });

      expect(mergeShardCases(shards, EVERY)).toEqual(expected);
    },
  );

  it("mergeShardCases keeps the other fields of each case", () => {
    const first = { optionSetId: "default", entryId: "entry-0", status: "ok" };
    const second = { optionSetId: "default", entryId: "entry-1", status: "failed" };
    const shards = [storedShard(1, ["entry-1"], [second]), storedShard(2, ["entry-0"], [first])];

    expect(mergeShardCases(shards, SOME)).toEqual([first, second]);
  });

  it("mergeShardCases of a file with some entries keeps any number per shard", () => {
    const shards = [
      storedShard(1, ["entry-7", "entry-2"], casesOf(["enum"], ["entry-7", "entry-2"])),
      storedShard(2, ["entry-5"], []),
      storedShard(3, ["entry-0"], casesOf(["enum"], ["entry-0"])),
    ];

    expect(mergeShardCases(shards, SOME)).toEqual(
      casesOf(["enum"], ["entry-0", "entry-2", "entry-7"]),
    );
  });

  it("mergeShardCases with a case stored twice throws SHARDS_INVALID", () => {
    const cases = casesOf(["default", "default"], ["entry-0"]);

    expect(() => mergeShardCases([storedShard(1, ["entry-0"], cases)], SOME)).toThrow(
      /default\/entry-0 is stored more than once/,
    );
  });

  it("mergeShardCases with a case of an entry another shard holds throws SHARDS_INVALID", () => {
    // Shard 1 stored a case of entry-2, which shard 2 holds; shard 2 stored nothing.
    const shards = [
      storedShard(1, ["entry-0", "entry-1"], casesOf(["default"], ENTRY_IDS.slice(0, 3))),
      storedShard(2, ["entry-2"], []),
    ];

    expect(() => mergeShardCases(shards, EVERY)).toThrow(
      /default\/entry-2 is stored by shard 1, which does not hold it/,
    );
  });

  it("mergeShardCases of a file of every entry with an entry missing throws SHARDS_INVALID", () => {
    const shards = [storedShard(1, ENTRY_IDS, casesOf(["default"], ENTRY_IDS.slice(1)))];

    expect(() => mergeShardCases(shards, EVERY)).toThrow(
      /Option set "default" has 9 of 10 entries/,
    );
  });

  it("mergeShardCases counts the entries of every shard for a file of every entry", () => {
    const shards = [
      storedShard(1, ["entry-0"], casesOf(["default"], ["entry-0"])),
      storedShard(2, ["entry-1"], []),
    ];

    expect(() => mergeShardCases(shards, EVERY)).toThrow(/has 1 of 2 entries/);
  });
});
