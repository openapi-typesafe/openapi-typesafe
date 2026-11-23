import type { CorpusEntry } from "../../domain/corpus-entry.ts";
import { HarnessError, HarnessErrorCode } from "../../domain/errors.ts";
import {
  compareGenerationSpeed,
  GenerationSpeed,
  type SpeedRemeasurement,
} from "../../domain/generation-speed.ts";
import type { GeneratorOptionSet } from "../../domain/option-matrix.ts";
import type { GenerationResult } from "../../domain/run-result.ts";
import { encodeJson } from "../codecs.ts";
import { documentPath, remeasuredOutputPath, speedRemeasurementsPath } from "../layout.ts";
import type { FileStore, GeneratorRunner, Logger } from "../ports.ts";
import { caseKey, readGenerationResults } from "../stored-outputs.ts";

export interface RemeasureSlowCasesDependencies {
  readonly cache: FileStore;
  readonly goldenRunner: GeneratorRunner;
  readonly candidateRunner: GeneratorRunner;
  readonly logger: Logger;
}

export interface RemeasureSlowCasesOptions {
  readonly goldenLabel: string;
  readonly candidateLabel: string;
  /** The corpus entries and option sets the results may name (the manifest and the matrix). */
  readonly entries: readonly CorpusEntry[];
  readonly optionSets: readonly GeneratorOptionSet[];
}

/** One generator run of a stored case, with its own time limit. */
interface CaseRun {
  readonly runner: GeneratorRunner;
  readonly label: string;
  readonly result: GenerationResult;
}

function findCase(options: RemeasureSlowCasesOptions, result: GenerationResult) {
  const entry = options.entries.find((candidate) => candidate.id === result.entryId);
  const optionSet = options.optionSets.find((candidate) => candidate.id === result.optionSetId);
  if (entry === undefined || optionSet === undefined) {
    const message = `Case ${caseKey(result)} of the results is not in the manifest or the matrix`;
    throw new HarnessError(HarnessErrorCode.StoredFileInvalid, message);
  }
  return { entry, optionSet };
}

/** The duration of a successful run; null when it fails or times out (nothing is measured). */
async function measureRun(
  { cache }: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
  { runner, label, result }: CaseRun,
): Promise<number | null> {
  const { entry, optionSet } = findCase(options, result);
  const output = remeasuredOutputPath(label, optionSet.id, entry.id);
  const outcome = await runner.run({
    schemaPath: cache.resolve(documentPath(entry)),
    outputPath: cache.resolve(output),
    flags: optionSet.flags,
    timeoutMs: result.timeLimitMs,
  });
  // The scratch output only times the run; the compared output stays the first run's.
  await cache.remove(output);
  return outcome.exitCode === 0 && !outcome.isTimedOut ? outcome.durationMs : null;
}

/** Golden first, then candidate, one after the other: nothing else runs while either is timed. */
async function remeasureCase(
  dependencies: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
  golden: GenerationResult,
  candidate: GenerationResult,
): Promise<SpeedRemeasurement | null> {
  const { goldenLabel, candidateLabel } = options;
  const goldenRun = { runner: dependencies.goldenRunner, label: goldenLabel, result: golden };
  const goldenMs = await measureRun(dependencies, options, goldenRun);
  const candidateRun = {
    runner: dependencies.candidateRunner,
    label: candidateLabel,
    result: candidate,
  };
  const candidateMs = await measureRun(dependencies, options, candidateRun);
  const base = { entryId: golden.entryId, optionSetId: golden.optionSetId };
  if (goldenMs === null || candidateMs === null) {
    // No re-measurement: the first measurement stands, and the case stays too slow.
    dependencies.logger.warn("speed_remeasurement_failed", { ...base, goldenMs, candidateMs });
    return null;
  }
  dependencies.logger.info("speed_remeasured", { ...base, goldenMs, candidateMs });
  return { ...base, goldenMs, candidateMs };
}

/**
 * Run each case whose candidate was too slow against the golden (`compareGenerationSpeed`) again,
 * golden and candidate one after the other, alone, and store the durations for `compare`
 * (ADR-038, 2026-11-23). The first runs shared the runner with other generator runs, so a noisy
 * night can double one ratio; a case fails as too slow only when the re-measurement agrees.
 */
export async function remeasureSlowCases(
  dependencies: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
): Promise<readonly SpeedRemeasurement[]> {
  const { cache } = dependencies;
  const goldenResults = await readGenerationResults(cache, options.goldenLabel);
  const candidateResults = await readGenerationResults(cache, options.candidateLabel);
  const candidates = new Map(candidateResults.map((result) => [caseKey(result), result]));
  const remeasurements: SpeedRemeasurement[] = [];
  for (const golden of goldenResults) {
    const candidate = candidates.get(caseKey(golden));
    const isTooSlow =
      candidate !== undefined &&
      compareGenerationSpeed(golden, candidate) === GenerationSpeed.TooSlow;
    const remeasurement = isTooSlow
      ? await remeasureCase(dependencies, options, golden, candidate)
      : null;
    if (remeasurement !== null) {
      remeasurements.push(remeasurement);
    }
  }
  const path = speedRemeasurementsPath(options.goldenLabel, options.candidateLabel);
  await cache.writeText(path, encodeJson(remeasurements));
  return remeasurements;
}
