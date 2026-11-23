import { decodeManifest, decodeShardWeights } from "../application/codecs.ts";
import { REPOSITORY_PATHS } from "../application/layout.ts";
import type { FileStore } from "../application/ports.ts";
import type { CorpusShard } from "../domain/corpus-shard.ts";
import { HarnessError, HarnessErrorCode } from "../domain/errors.ts";
import type { CorpusManifest } from "../domain/manifest.ts";
import type { HarnessContainer } from "./container.ts";
import { type HarnessCommand, requireOption } from "./settings.ts";

/** The corpus manifest of the repository; the manifest command writes it. */
export async function readManifest(container: HarnessContainer): Promise<CorpusManifest> {
  const text = await container.repository.readText(REPOSITORY_PATHS.manifest);
  if (text === undefined) {
    throw new HarnessError(
      HarnessErrorCode.StoredFileInvalid,
      "No corpus manifest; run the manifest command first",
    );
  }
  return decodeManifest(text);
}

/**
 * The measured cost of each entry for a sharded `generate` (ADR-038); none without `--shard`. A
 * sharded run without the table fails: it would deal the largest documents out by chance.
 */
export async function readShardWeights(
  repository: FileStore,
  shard: CorpusShard | undefined,
): Promise<ReadonlyMap<string, number>> {
  if (shard === undefined) {
    return new Map();
  }
  const text = await repository.readText(REPOSITORY_PATHS.shardWeights);
  if (text === undefined) {
    const message = `No ${REPOSITORY_PATHS.shardWeights}; run the shard-weights command first`;
    throw new HarnessError(HarnessErrorCode.StoredFileInvalid, message);
  }
  return decodeShardWeights(text);
}

/** `--golden` and `--candidate`, both required by the command. */
export function readLabels(container: HarnessContainer, command: HarnessCommand) {
  return {
    goldenLabel: requireOption(container.settings.golden, "golden", command),
    candidateLabel: requireOption(container.settings.candidate, "candidate", command),
  };
}
