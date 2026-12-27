import type { CorpusEntry } from "../../domain/corpus-entry.ts";
import { extractErrorExcerpt } from "../../domain/error-excerpt.ts";
import { HarnessError, HarnessErrorCode } from "../../domain/errors.ts";
import {
  confirmGenerationSpeed,
  GenerationSpeed,
  RemeasureSkipReason,
  type SkippedRemeasurement,
  type SpeedMeasurement,
  type SpeedRemeasurement,
} from "../../domain/generation-speed.ts";
import type { GeneratorOptionSet } from "../../domain/option-matrix.ts";
import {
  type CaseRuns,
  type DocumentRemeasurement,
  planRemeasurements,
} from "../../domain/remeasure-plan.ts";
import type { GenerationResult } from "../../domain/run-result.ts";
import { encodeJson } from "../codecs.ts";
import {
  documentPath,
  REMEASURE_DIRECTORY,
  remeasuredOutputPath,
  speedRemeasurementsPath,
} from "../layout.ts";
import type {
  DirectoryEraser,
  FileStore,
  GeneratorRunner,
  GeneratorRunOutcome,
  LogFields,
  Logger,
} from "../ports.ts";
import { caseKey, readGenerationResults } from "../stored-outputs.ts";

export interface RemeasureSlowCasesDependencies {
  readonly cache: FileStore;
  /** Removes the scratch outputs at the end. */
  readonly eraser: DirectoryEraser;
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
  /**
   * Generator time the re-runs may take in all; no case is started once it is spent
   * (`HARNESS_DEFAULTS.remeasureBudgetMs`).
   */
  readonly budgetMs: number;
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

async function runAgain(
  { cache }: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
  { runner, label, result }: CaseRun,
): Promise<GeneratorRunOutcome> {
  const { entry, optionSet } = findCase(options, result);
  return runner.run({
    schemaPath: cache.resolve(documentPath(entry)),
    outputPath: cache.resolve(remeasuredOutputPath(label, optionSet.id, entry.id)),
    flags: optionSet.flags,
    timeoutMs: result.timeLimitMs,
  });
}

/** The generator time a re-run took, and its duration when it succeeded. */
interface TimedRun {
  readonly spentMs: number;
  readonly measuredMs: number | null;
}

/** One re-run. A failed one measures nothing and is logged; the case keeps its first verdict. */
async function timeRun(
  dependencies: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
  run: CaseRun,
): Promise<TimedRun> {
  const outcome = await runAgain(dependencies, options, run);
  if (outcome.exitCode === 0 && !outcome.isTimedOut) {
    return { spentMs: outcome.durationMs, measuredMs: outcome.durationMs };
  }
  dependencies.logger.warn("speed_remeasurement_failed", {
    entryId: run.result.entryId,
    optionSetId: run.result.optionSetId,
    label: run.label,
    exitCode: outcome.exitCode,
    isTimedOut: outcome.isTimedOut,
    errorExcerpt: extractErrorExcerpt(outcome.stderr),
  });
  return { spentMs: outcome.durationMs, measuredMs: null };
}

/** The generator time a case's re-runs took, and their durations when both succeeded. */
interface CaseOutcome {
  readonly spentMs: number;
  readonly speed: SpeedMeasurement | null;
}

/** Golden first, then candidate, one after the other: nothing else runs while either is timed. */
async function remeasureCase(
  dependencies: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
  { golden, candidate }: CaseRuns,
): Promise<CaseOutcome> {
  const goldenRun = { runner: dependencies.goldenRunner, label: options.goldenLabel };
  const goldenTime = await timeRun(dependencies, options, { ...goldenRun, result: golden });
  if (goldenTime.measuredMs === null) {
    // Without the golden duration a candidate run measures nothing; save its time.
    return { spentMs: goldenTime.spentMs, speed: null };
  }
  const candidateRun = { runner: dependencies.candidateRunner, label: options.candidateLabel };
  const candidateTime = await timeRun(dependencies, options, {
    ...candidateRun,
    result: candidate,
  });
  const spentMs = goldenTime.spentMs + candidateTime.spentMs;
  if (candidateTime.measuredMs === null) {
    return { spentMs, speed: null };
  }
  const speed = { goldenMs: goldenTime.measuredMs, candidateMs: candidateTime.measuredMs };
  const key = { entryId: golden.entryId, optionSetId: golden.optionSetId };
  dependencies.logger.info("speed_remeasured", { ...key, ...speed });
  return { spentMs, speed };
}

/** A case that stays too slow, or has no second measurement, fails the gate. */
function isConfirmed(speed: SpeedMeasurement | null): boolean {
  if (speed === null) {
    return true;
  }
  return confirmGenerationSpeed(GenerationSpeed.TooSlow, speed).speed === GenerationSpeed.TooSlow;
}

/** The re-measurements and skipped cases so far, and the generator time the re-runs took. */
interface RemeasureProgress {
  spentMs: number;
  readonly remeasurements: SpeedRemeasurement[];
  readonly skipped: SkippedRemeasurement[];
}

/**
 * Record and log the cases of a document left without a second run, so the gate and the report
 * can say why. A budget skip is a warning: those cases may fail the gate only for want of a
 * second run. After a confirmed case the gate fails anyway.
 */
function skipCases(
  { logger }: RemeasureSlowCasesDependencies,
  { entryId, cases }: DocumentRemeasurement,
  progress: RemeasureProgress,
  fields: LogFields & { readonly reason: RemeasureSkipReason },
): void {
  if (cases.length === 0) {
    return;
  }
  for (const { golden } of cases) {
    const { optionSetId } = golden;
    progress.skipped.push({ entryId: golden.entryId, optionSetId, skipReason: fields.reason });
  }
  const optionSetIds = cases.map(({ golden }) => golden.optionSetId);
  const level = fields.reason === RemeasureSkipReason.BudgetSpent ? "warn" : "info";
  logger[level]("speed_remeasurement_skipped", {
    entryId,
    optionSetIds: optionSetIds.join(","),
    ...fields,
  });
}

/**
 * Re-run the too-slow cases of a document, highest first ratio first, while the budget lasts. A
 * re-measurement decides only the case it ran. The first case it confirms fails the gate, so the
 * rest of the document keeps its first verdict without a second run.
 */
async function remeasureDocument(
  dependencies: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
  document: DocumentRemeasurement,
  progress: RemeasureProgress,
): Promise<void> {
  for (const [index, caseRuns] of document.cases.entries()) {
    if (progress.spentMs >= options.budgetMs) {
      const { spentMs } = progress;
      const reason = RemeasureSkipReason.BudgetSpent;
      const rest = { ...document, cases: document.cases.slice(index) };
      skipCases(dependencies, rest, progress, { reason, spentMs, budgetMs: options.budgetMs });
      return;
    }
    const outcome = await remeasureCase(dependencies, options, caseRuns);
    progress.spentMs += outcome.spentMs;
    const { entryId, optionSetId } = caseRuns.golden;
    if (outcome.speed !== null) {
      progress.remeasurements.push({ entryId, optionSetId, ...outcome.speed });
    }
    if (isConfirmed(outcome.speed)) {
      const reason = RemeasureSkipReason.DocumentConfirmed;
      const rest = { ...document, cases: document.cases.slice(index + 1) };
      skipCases(dependencies, rest, progress, { reason, confirmedOptionSetId: optionSetId });
      return;
    }
  }
}

async function readCaseRuns(
  cache: FileStore,
  options: RemeasureSlowCasesOptions,
): Promise<CaseRuns[]> {
  const goldenResults = await readGenerationResults(cache, options.goldenLabel);
  const candidateResults = await readGenerationResults(cache, options.candidateLabel);
  const candidates = new Map(candidateResults.map((result) => [caseKey(result), result]));
  return goldenResults.flatMap((golden) => {
    const candidate = candidates.get(caseKey(golden));
    return candidate === undefined ? [] : [{ golden, candidate }];
  });
}

/**
 * Run the too-slow cases again, golden and candidate one after the other, alone, and store the
 * durations for `compare` (ADR-038, 2026-11-23). The first runs shared the runner with other
 * generator runs, so a noisy night can double one ratio; a case fails as too slow only when its
 * own re-measurement agrees, or when it has none. The file holds the skipped cases too, with
 * their reason, and is written even when empty, so every shard has it. Returns the
 * re-measurements.
 */
export async function remeasureSlowCases(
  dependencies: RemeasureSlowCasesDependencies,
  options: RemeasureSlowCasesOptions,
): Promise<readonly SpeedRemeasurement[]> {
  const { cache } = dependencies;
  const documents = planRemeasurements(await readCaseRuns(cache, options));
  const progress: RemeasureProgress = { spentMs: 0, remeasurements: [], skipped: [] };
  try {
    for (const document of documents) {
      await remeasureDocument(dependencies, options, document, progress);
    }
    const path = speedRemeasurementsPath(options.goldenLabel, options.candidateLabel);
    await cache.writeText(path, encodeJson([...progress.remeasurements, ...progress.skipped]));
    return progress.remeasurements;
  } finally {
    await dependencies.eraser.erase(cache.resolve(REMEASURE_DIRECTORY));
  }
}
