import { HarnessError, HarnessErrorCode } from "../../domain/errors.ts";
import { type EntryCost, measureShardWeights } from "../../domain/shard-weights.ts";
import { decodeComparisonResults, encodeShardWeights } from "../codecs.ts";
import {
  isComparisonWithin,
  joinPath,
  REPOSITORY_PATHS,
  RESULTS_DIRECTORY,
  SHARD_DESCRIPTOR_PATH,
} from "../layout.ts";
import type { DirectoryLister, FileStore } from "../ports.ts";
import { readGenerationResults } from "../stored-outputs.ts";

export interface WriteShardWeightsDependencies {
  readonly cache: FileStore;
  /** Lists the same directory as `cache`. */
  readonly cacheLister: DirectoryLister;
  readonly repository: FileStore;
}

/** The measured costs of one kind, and what they were measured on. */
interface CostSource {
  readonly costs: readonly EntryCost[];
  readonly names: readonly string[];
}

async function generationCosts(cache: FileStore, labels: readonly string[]): Promise<CostSource> {
  const costs = [];
  for (const label of labels) {
    costs.push(...(await readGenerationResults(cache, label)));
  }
  return { costs, names: labels };
}

/** The type checks of every comparison between two of the labels. */
async function typeCheckCosts(
  dependencies: WriteShardWeightsDependencies,
  labels: readonly string[],
): Promise<CostSource> {
  const files = await dependencies.cacheLister.listFiles(RESULTS_DIRECTORY);
  const names = files.filter((name) => isComparisonWithin(name, labels));
  const costs = [];
  for (const name of names) {
    const text = (await dependencies.cache.readText(joinPath(RESULTS_DIRECTORY, name))) ?? "";
    const comparisons = decodeComparisonResults(text);
    costs.push(
      ...comparisons.map(({ entryId, typeCheckMs }) => ({ entryId, durationMs: typeCheckMs })),
    );
  }
  return { costs, names };
}

function describeSources(generation: CostSource, typeChecks: CostSource): string {
  const comparisons = typeChecks.names.length === 0 ? "none" : typeChecks.names.join(", ");
  return (
    `Seconds per corpus entry (harness shard-weights): generator runs of ` +
    `${generation.costs.length} cases of ${generation.names.join(", ")}, plus type checks of ` +
    `${typeChecks.costs.length} compared cases (comparisons: ${comparisons}). The opt-in ` +
    `check is not counted. generate --shard deals the entries out by these weights.`
  );
}

/**
 * Write `corpus/shard-weights.json` from whole-corpus results (an unsharded run, or the merged
 * results of every shard; ADR-038): per entry, the generator time of every case of `labels`, plus
 * the type-check time of every comparison between two of them. A shard job runs these labels and
 * comparisons, so the sum is the cost of an entry to its shard. Results of one shard would leave
 * the other entries at the median weight, so they are refused.
 */
export async function writeShardWeights(
  dependencies: WriteShardWeightsDependencies,
  labels: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (await dependencies.cache.exists(SHARD_DESCRIPTOR_PATH)) {
    const message = "The results are one shard; merge every shard first, so each entry is measured";
    throw new HarnessError(HarnessErrorCode.StoredFileInvalid, message);
  }
  const generation = await generationCosts(dependencies.cache, labels);
  const typeChecks = await typeCheckCosts(dependencies, labels);
  const weights = measureShardWeights([...generation.costs, ...typeChecks.costs]);
  await dependencies.repository.writeText(
    REPOSITORY_PATHS.shardWeights,
    encodeShardWeights(describeSources(generation, typeChecks), weights),
  );
  return weights;
}
