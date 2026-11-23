import type { ShardDescriptor } from "../../domain/corpus-shard.ts";
import { HarnessError, HarnessErrorCode } from "../../domain/errors.ts";
import { compareOrdinal } from "../../domain/ordering.ts";
import {
  mergeEntryPositions,
  mergeShardCases,
  type ShardCase,
  ShardFileCoverage,
} from "../../domain/shard-merge.ts";
import {
  decodeComparisonResults,
  decodeGenerationResults,
  decodeOptInResults,
  decodeShardDescriptor,
  decodeSpeedRemeasurements,
  encodeJson,
} from "../codecs.ts";
import {
  joinPath,
  RESULT_FILE_SUFFIXES,
  RESULTS_DIRECTORY,
  SHARD_DESCRIPTOR_FILE,
  SHARD_DESCRIPTOR_PATH,
} from "../layout.ts";
import type { DirectoryLister, FileStore, Logger } from "../ports.ts";

export interface MergeShardResultsDependencies {
  /** The directory with one subdirectory per shard, each a copy of a shard's results directory. */
  readonly shards: FileStore;
  /** Lists the same directory as `shards`. */
  readonly shardLister: DirectoryLister;
  /** The harness cache; the merged files go to its results directory. */
  readonly cache: FileStore;
  readonly logger: Logger;
}

export interface MergedFile {
  readonly name: string;
  readonly caseCount: number;
}

export interface MergeSummary {
  readonly shardCount: number;
  readonly files: readonly MergedFile[];
}

interface ResultFileKind {
  readonly suffix: string;
  readonly decode: (text: string) => readonly ShardCase[];
  readonly coverage: ShardFileCoverage;
}

/** Every kind of result file; a file of another kind cannot be merged. */
const RESULT_FILE_KINDS: readonly ResultFileKind[] = [
  {
    suffix: RESULT_FILE_SUFFIXES.generation,
    decode: decodeGenerationResults,
    coverage: ShardFileCoverage.EveryEntry,
  },
  {
    suffix: RESULT_FILE_SUFFIXES.comparison,
    decode: decodeComparisonResults,
    coverage: ShardFileCoverage.EveryEntry,
  },
  {
    suffix: RESULT_FILE_SUFFIXES.optIn,
    decode: decodeOptInResults,
    coverage: ShardFileCoverage.EveryEntry,
  },
  // Only the cases a shard re-measured: any number per shard, none at all in most.
  {
    suffix: RESULT_FILE_SUFFIXES.speed,
    decode: decodeSpeedRemeasurements,
    coverage: ShardFileCoverage.SomeEntries,
  },
];

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.ShardsInvalid, message);
}

function kindOf(name: string): ResultFileKind {
  const kind = RESULT_FILE_KINDS.find(({ suffix }) => name.endsWith(suffix));
  if (kind === undefined) {
    throw invalid(
      `Cannot merge ${name}: not a generation, comparison, opt-in or speed result file`,
    );
  }
  return kind;
}

async function readRequired(store: FileStore, path: string): Promise<string> {
  const text = await store.readText(path);
  if (text === undefined) {
    throw invalid(`Missing ${store.resolve(path)}`);
  }
  return text;
}

interface ShardDirectory {
  readonly directory: string;
  readonly shard: ShardDescriptor;
}

/** Every shard of one split exactly once, ordered by index. */
async function readShardDirectories(
  dependencies: MergeShardResultsDependencies,
): Promise<ShardDirectory[]> {
  const { shards } = dependencies;
  const directories = await dependencies.shardLister.listDirectories("");
  if (directories.length === 0) {
    throw invalid(`No shard directories in ${shards.resolve("")}`);
  }
  const read = await Promise.all(
    directories.map(async (directory) => {
      const text = await readRequired(shards, joinPath(directory, SHARD_DESCRIPTOR_FILE));
      return { directory, shard: decodeShardDescriptor(text) };
    }),
  );
  const sorted = read.sort((left, right) => left.shard.index - right.shard.index);
  const isComplete = sorted.every(
    ({ shard }, position) => shard.index === position + 1 && shard.count === sorted.length,
  );
  if (!isComplete) {
    const found = sorted.map(
      ({ directory, shard }) => `${directory}=${shard.index}/${shard.count}`,
    );
    throw invalid(`The directories are not shards 1 to N of one split: ${found.join(", ")}`);
  }
  return sorted;
}

/** The result file names, which every shard must have: all shards run the same commands. */
async function readFileNames(
  lister: DirectoryLister,
  directories: readonly ShardDirectory[],
): Promise<string[]> {
  const listed = await Promise.all(
    directories.map(async ({ directory }) => ({
      directory,
      names: (await lister.listFiles(directory)).filter((name) => name !== SHARD_DESCRIPTOR_FILE),
    })),
  );
  const names = [...new Set(listed.flatMap((shard) => shard.names))].sort(compareOrdinal);
  for (const { directory, names: shardNames } of listed) {
    const missing = names.filter((name) => !shardNames.includes(name));
    if (missing.length > 0) {
      throw invalid(`Shard ${directory} has no ${missing.join(", ")}`);
    }
  }
  return names;
}

async function mergeFile(
  dependencies: MergeShardResultsDependencies,
  directories: readonly ShardDirectory[],
  name: string,
): Promise<MergedFile> {
  const { decode, coverage } = kindOf(name);
  const shards = await Promise.all(
    directories.map(async ({ directory, shard }) => ({
      descriptor: shard,
      cases: decode(await readRequired(dependencies.shards, joinPath(directory, name))),
    })),
  );
  const merged = mergeShardCases(shards, coverage);
  await dependencies.cache.writeText(joinPath(RESULTS_DIRECTORY, name), encodeJson(merged));
  return { name, caseCount: merged.length };
}

/**
 * Merge the result files of every shard of a sharded full run (ADR-038) into the cache, as if one
 * job had run them all, so that `gate` and `report` work unchanged. Fails with SHARDS_INVALID when
 * a shard is missing, twice, from another split, or lacks a file the others have.
 */
export async function mergeShardResults(
  dependencies: MergeShardResultsDependencies,
): Promise<MergeSummary> {
  const directories = await readShardDirectories(dependencies);
  // Every entry in exactly one shard, before each file is checked against its own shard.
  mergeEntryPositions(directories.map(({ shard }) => shard));
  const names = await readFileNames(dependencies.shardLister, directories);
  const files: MergedFile[] = [];
  for (const name of names) {
    files.push(await mergeFile(dependencies, directories, name));
  }
  // The merged results are the whole selection, not one shard.
  await dependencies.cache.remove(SHARD_DESCRIPTOR_PATH);
  for (const file of files) {
    dependencies.logger.info("shard_results_merged", { ...file, shardCount: directories.length });
  }
  return { shardCount: directories.length, files };
}
