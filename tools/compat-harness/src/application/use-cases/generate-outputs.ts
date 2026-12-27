import type { CorpusEntry } from "../../domain/corpus-entry.ts";
import { type CorpusShard, type ShardDescriptor, selectShard } from "../../domain/corpus-shard.ts";
import { extractErrorExcerpt } from "../../domain/error-excerpt.ts";
import type { GeneratorOptionSet } from "../../domain/option-matrix.ts";
import { type GenerationResult, GenerationStatus } from "../../domain/run-result.ts";
import { shardWeightOf } from "../../domain/shard-weights.ts";
import { caseTimeLimitMs, isNearTimeout, type TimeLimitPolicy } from "../../domain/time-limits.ts";
import { encodeJson } from "../codecs.ts";
import { mapWithConcurrency } from "../concurrency.ts";
import {
  documentPath,
  generationResultsPath,
  isSpeedRemeasurementsOf,
  outputPath,
  RESULTS_DIRECTORY,
  SHARD_DESCRIPTOR_PATH,
} from "../layout.ts";
import type {
  DirectoryLister,
  FileStore,
  GeneratorRun,
  GeneratorRunner,
  GeneratorRunOutcome,
  Logger,
} from "../ports.ts";
import { caseKey } from "../stored-outputs.ts";

export interface GenerateOutputsDependencies {
  readonly cache: FileStore;
  /** Lists the same directory as `cache`. */
  readonly cacheLister: DirectoryLister;
  readonly runner: GeneratorRunner;
  readonly logger: Logger;
}

export interface GenerateOutputsOptions {
  /** Name of the generator under test, for example "fork-base"; used in output paths. */
  readonly label: string;
  /** The selected corpus; with `shard`, only that shard of it is generated. */
  readonly entries: readonly CorpusEntry[];
  /** Absent: every entry (a local or per-PR run). */
  readonly shard?: CorpusShard;
  /** Measured cost of each entry by id, by which the shards are dealt out (`shardWeightOf`). */
  readonly shardWeights: ReadonlyMap<string, number>;
  readonly optionSets: readonly GeneratorOptionSet[];
  readonly concurrency: number;
  readonly timeLimits: TimeLimitPolicy;
  /**
   * Durations of the reference runs by `caseKey` (the golden runs of the same cases, see
   * `referenceDurations`); a case without one gets the fallback limit.
   */
  readonly referenceDurations: ReadonlyMap<string, number>;
  /**
   * How many more times a run that hit the time limit is started. One slow runner or a burst of
   * load on it can push a normal run over the limit once; a hang hits it every time.
   */
  readonly timeoutRetries: number;
}

const MISSING_DOCUMENT_EXCERPT = "corpus document is not in the cache; run the fetch command first";

function toStatus(outcome: GeneratorRunOutcome, isOutputWritten: boolean): GenerationStatus {
  if (outcome.isTimedOut) {
    return GenerationStatus.TimedOut;
  }
  return outcome.exitCode === 0 && isOutputWritten ? GenerationStatus.Ok : GenerationStatus.Failed;
}

interface AttemptedRun {
  readonly outcome: GeneratorRunOutcome;
  readonly attemptCount: number;
}

/**
 * One generator run (writing `output`, a cache path), started again while it times out, at most
 * `retries` more times.
 */
async function runRetryingTimeouts(
  { cache, runner, logger }: GenerateOutputsDependencies,
  run: GeneratorRun,
  output: string,
  retries: number,
): Promise<AttemptedRun> {
  for (let attempt = 1; ; attempt++) {
    // A stale file from an earlier run must not make a failed run look successful.
    await cache.remove(output);
    const outcome = await runner.run(run);
    if (!outcome.isTimedOut || attempt > retries) {
      return { outcome, attemptCount: attempt };
    }
    logger.warn("generation_timeout_retried", { output, attempt });
  }
}

interface GenerationCase {
  readonly entry: CorpusEntry;
  readonly optionSet: GeneratorOptionSet;
}

async function generateCase(
  dependencies: GenerateOutputsDependencies,
  options: GenerateOutputsOptions,
  { entry, optionSet }: GenerationCase,
): Promise<GenerationResult> {
  const base = { entryId: entry.id, optionSetId: optionSet.id };
  const referenceMs = options.referenceDurations.get(caseKey(base));
  const timeLimitMs = caseTimeLimitMs(options.timeLimits, referenceMs);
  const schema = documentPath(entry);
  if (!(await dependencies.cache.exists(schema))) {
    const status = GenerationStatus.Failed;
    const errorExcerpt = MISSING_DOCUMENT_EXCERPT;
    return { ...base, status, durationMs: 0, timeLimitMs, attemptCount: 0, errorExcerpt };
  }
  const output = outputPath(options.label, optionSet.id, entry.id);
  const run = {
    schemaPath: dependencies.cache.resolve(schema),
    outputPath: dependencies.cache.resolve(output),
    flags: optionSet.flags,
    timeoutMs: timeLimitMs,
  };
  const { outcome, attemptCount } = await runRetryingTimeouts(
    dependencies,
    run,
    output,
    options.timeoutRetries,
  );
  const status = toStatus(outcome, await dependencies.cache.exists(output));
  const errorExcerpt = status === GenerationStatus.Ok ? "" : extractErrorExcerpt(outcome.stderr);
  const { durationMs } = outcome;
  return { ...base, status, durationMs, timeLimitMs, attemptCount, errorExcerpt };
}

/** Record which shard the results directory holds, so `merge` can check that none is missing. */
async function recordShard(cache: FileStore, shard: ShardDescriptor | undefined): Promise<void> {
  if (shard === undefined) {
    await cache.remove(SHARD_DESCRIPTOR_PATH);
    return;
  }
  await cache.writeText(SHARD_DESCRIPTOR_PATH, encodeJson(shard));
}

/** The entries of the run: all of them, or the shard's with their positions in the selection. */
function selectEntries(options: GenerateOutputsOptions) {
  if (options.shard === undefined) {
    return { entries: options.entries, descriptor: undefined };
  }
  const weightOf = shardWeightOf(options.shardWeights);
  const selected = selectShard(options.entries, options.shard, (entry) => weightOf(entry.id));
  const entryPositions = Object.fromEntries(
    selected.map(({ item, position }) => [item.id, position]),
  );
  return {
    entries: selected.map(({ item }) => item),
    descriptor: { ...options.shard, entryPositions },
  };
}

/**
 * Re-measurements of the label's earlier outputs no longer apply: a stale one could clear a case
 * that is slow in this run.
 */
async function removeStaleRemeasurements(
  dependencies: GenerateOutputsDependencies,
  label: string,
): Promise<void> {
  const names = await dependencies.cacheLister.listFiles(RESULTS_DIRECTORY);
  for (const name of names.filter((candidate) => isSpeedRemeasurementsOf(candidate, label))) {
    await dependencies.cache.remove(`${RESULTS_DIRECTORY}/${name}`);
  }
}

/**
 * Run one generator over every entry (of the shard, when given) and option set, store the outputs
 * in the cache, and write the per-case results. A failing or hanging case is a result, not an
 * error: the corpus is expected to contain documents the original generator cannot handle.
 */
export async function generateOutputs(
  dependencies: GenerateOutputsDependencies,
  options: GenerateOutputsOptions,
): Promise<readonly GenerationResult[]> {
  const { entries, descriptor } = selectEntries(options);
  await removeStaleRemeasurements(dependencies, options.label);
  const cases = options.optionSets.flatMap((optionSet) =>
    entries.map((entry) => ({ entry, optionSet })),
  );
  const results = await mapWithConcurrency(cases, options.concurrency, async (generationCase) => {
    const result = await generateCase(dependencies, options, generationCase);
    const log = result.status === GenerationStatus.Ok ? "info" : "warn";
    dependencies.logger[log]("generation_finished", { label: options.label, ...result });
    if (isNearTimeout(result)) {
      dependencies.logger.warn("generation_near_timeout", { label: options.label, ...result });
    }
    return result;
  });
  await dependencies.cache.writeText(generationResultsPath(options.label), encodeJson(results));
  await recordShard(dependencies.cache, descriptor);
  return results;
}
