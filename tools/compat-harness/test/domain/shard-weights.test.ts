import { describe, expect, it } from "vitest";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import { GenerationStatus } from "../../src/domain/run-result.ts";
import { measureShardWeights, shardWeightOf } from "../../src/domain/shard-weights.ts";

function result(entryId: string, durationMs: number) {
  return {
    entryId: entryId as CorpusEntryId,
    optionSetId: "default",
    status: GenerationStatus.Ok,
    durationMs,
    timeLimitMs: 120_000,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

describe("shardWeightOf", () => {
  it("shardWeightOf gives a measured entry its weight and a new one the median", () => {
    const weightOf = shardWeightOf(
      new Map([
        ["a", 9],
        ["b", 1],
        ["c", 4],
        ["d", 6],
      ]),
    );

    expect(["a", "b", "new"].map(weightOf)).toEqual([9, 1, 6]);
  });

  it("shardWeightOf without measured weights weighs every entry the same", () => {
    const weightOf = shardWeightOf(new Map());

    expect(["a", "b"].map(weightOf)).toEqual([1, 1]);
  });
});

describe("measureShardWeights", () => {
  it("measureShardWeights sums the seconds of each entry's cases, rounded up", () => {
    const weights = measureShardWeights([
      result("a", 1_500),
      result("b", 0),
      result("a", 2_000),
      result("b", 1),
    ]);

    expect([...weights]).toEqual([
      ["a", 4],
      ["b", 1],
    ]);
  });
});
