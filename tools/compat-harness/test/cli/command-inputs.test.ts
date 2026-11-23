import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { decodeManifest, encodeShardWeights } from "../../src/application/codecs.ts";
import { REPOSITORY_PATHS } from "../../src/application/layout.ts";
import { readShardWeights } from "../../src/cli/command-inputs.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";
import { InMemoryFileStore } from "../fakes/in-memory-file-store.ts";

const HARNESS_DIRECTORY = fileURLToPath(new URL("../../", import.meta.url));
const SHARD = { index: 1, count: 16 };

describe("readShardWeights", () => {
  it("readShardWeights without a shard reads nothing", async () => {
    expect(await readShardWeights(new InMemoryFileStore(), undefined)).toEqual(new Map());
  });

  it("readShardWeights of a shard reads the table of the repository", async () => {
    const repository = new InMemoryFileStore();
    const weights = new Map([["e", 3]]);
    repository.files.set(REPOSITORY_PATHS.shardWeights, encodeShardWeights("tests", weights));

    expect(await readShardWeights(repository, SHARD)).toEqual(weights);
  });

  it("readShardWeights of a shard without the table throws STORED_FILE_INVALID", async () => {
    const reading = readShardWeights(new InMemoryFileStore(), SHARD);

    await expect(reading).rejects.toMatchObject({ code: HarnessErrorCode.StoredFileInvalid });
    await expect(reading).rejects.toThrow(/run the shard-weights command first/);
  });

  it("readShardWeights reads the committed table: a positive whole weight for every entry", async () => {
    const repository = new InMemoryFileStore();
    for (const path of [REPOSITORY_PATHS.shardWeights, REPOSITORY_PATHS.manifest]) {
      repository.files.set(path, readFileSync(`${HARNESS_DIRECTORY}${path}`, "utf8"));
    }
    const manifest = decodeManifest(repository.files.get(REPOSITORY_PATHS.manifest) ?? "");

    const weights = await readShardWeights(repository, SHARD);

    const entryIds = manifest.entries.map(({ id }) => id as string);
    expect(entryIds.filter((entryId) => !weights.has(entryId))).toEqual([]);
    expect([...weights.keys()].filter((entryId) => !entryIds.includes(entryId))).toEqual([]);
    const invalid = [...weights].filter(([, weight]) => !Number.isInteger(weight) || weight <= 0);
    expect(invalid).toEqual([]);
  });
});
