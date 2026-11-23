import { describe, expect, it } from "vitest";
import { decodeShardWeights, encodeJson } from "../../src/application/codecs.ts";
import {
  comparisonResultsPath,
  generationResultsPath,
  REPOSITORY_PATHS,
  SHARD_DESCRIPTOR_PATH,
} from "../../src/application/layout.ts";
import { writeShardWeights } from "../../src/application/use-cases/write-shard-weights.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";
import { NOT_SLOWER } from "../../src/domain/generation-speed.ts";
import { ComparisonStatus, GenerationStatus } from "../../src/domain/run-result.ts";
import { InMemoryFileStore } from "../fakes/in-memory-file-store.ts";

function result(entryId: string, durationMs: number) {
  return {
    entryId,
    optionSetId: "default",
    status: GenerationStatus.Ok,
    durationMs,
    timeLimitMs: 120_000,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

function comparison(entryId: string, typeCheckMs: number) {
  return {
    entryId,
    optionSetId: "default",
    status: ComparisonStatus.TypeIdentical,
    firstDifferentLine: 1,
    differentLineCount: 1,
    differentTypeNames: [],
    intentionalDifferenceIds: [],
    speed: NOT_SLOWER,
    typeCheckMs,
  };
}

function setUp() {
  const cache = new InMemoryFileStore();
  const store = (path: string, records: readonly object[]) =>
    cache.files.set(path, encodeJson(records));
  store(generationResultsPath("fork-base"), [result("a", 2_000)]);
  store(generationResultsPath("current"), [result("a", 3_000), result("b", 500)]);
  store(generationResultsPath("upstream"), [result("a", 60_000)]);
  store(comparisonResultsPath("fork-base", "current"), [comparison("a", 4_000)]);
  store(comparisonResultsPath("upstream", "fork-base"), [comparison("a", 60_000)]);
  return { cache, cacheLister: cache, repository: new InMemoryFileStore() };
}

describe("writeShardWeights", () => {
  it("writeShardWeights sums the generator runs of the labels and their type checks", async () => {
    const dependencies = setUp();

    const weights = await writeShardWeights(dependencies, ["fork-base", "current"]);

    const text = dependencies.repository.files.get(REPOSITORY_PATHS.shardWeights) ?? "";
    expect([...decodeShardWeights(text)]).toEqual([
      ["a", 9],
      ["b", 1],
    ]);
    expect([...weights]).toEqual([...decodeShardWeights(text)]);
    const { description } = JSON.parse(text);
    expect(description).toContain("3 cases of fork-base, current");
    expect(description).toContain("1 compared cases (comparisons: fork-base__vs__current");
  });

  it("writeShardWeights without comparisons of the labels says so", async () => {
    const dependencies = setUp();

    await writeShardWeights(dependencies, ["current"]);

    const text = dependencies.repository.files.get(REPOSITORY_PATHS.shardWeights) ?? "";
    expect(JSON.parse(text).description).toContain("0 compared cases (comparisons: none)");
  });

  it("writeShardWeights with the results of one shard throws STORED_FILE_INVALID", async () => {
    const dependencies = setUp();
    dependencies.cache.files.set(SHARD_DESCRIPTOR_PATH, "{}");

    const writing = writeShardWeights(dependencies, ["fork-base"]);

    await expect(writing).rejects.toMatchObject({ code: HarnessErrorCode.StoredFileInvalid });
    expect(dependencies.repository.files.size).toBe(0);
  });
});
