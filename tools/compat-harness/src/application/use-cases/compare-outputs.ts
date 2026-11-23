import { isGateFailure } from "../../domain/gate-failure.ts";
import type { SpeedVerdict } from "../../domain/generation-speed.ts";
import type { IntentionalDifference } from "../../domain/intentional-differences.ts";
import { isIntersectedEnumUnified } from "../../domain/intersected-enums.ts";
import { isEnumMergeFixed } from "../../domain/merged-enums.ts";
import {
  type ComparisonResult,
  ComparisonStatus,
  type GenerationResult,
  GenerationStatus,
} from "../../domain/run-result.ts";
import { isSharedEnumSplit } from "../../domain/shared-enums.ts";
import { comparableTexts, compareComparableTexts } from "../../domain/text-comparison.ts";
import { caseSpeed, logSlowerRun, readSpeedRemeasurements } from "../case-speed.ts";
import { encodeJson } from "../codecs.ts";
import { mapWithConcurrency } from "../concurrency.ts";
import { countErrorsOrStop, isCheckerLimit } from "../error-counts.ts";
import { comparisonResultsPath, outputPath } from "../layout.ts";
import type {
  CheckedText,
  FileStore,
  Logger,
  MonotonicClock,
  OutputCompiler,
  TypeDifferences,
  TypeIdentityChecker,
} from "../ports.ts";
import { caseKey, readGenerationResults, readOutput } from "../stored-outputs.ts";

export interface CompareOutputsDependencies {
  readonly cache: FileStore;
  readonly logger: Logger;
  /** Times the type checks of each case, for `shard-weights`. */
  readonly monotonicClock: MonotonicClock;
  /**
   * Absent when only the text comparison is wanted (the type check compiles every pair and is
   * slow).
   */
  readonly typeChecker?: TypeIdentityChecker;
  /**
   * Tells a fix of golden output that does not compile from a type change; without it every
   * changed type is a difference.
   */
  readonly outputCompiler?: OutputCompiler;
  /** Rewrites of the golden text for fixes made on purpose; none when absent. */
  readonly intentionalDifferences?: readonly IntentionalDifference[];
}

export interface CompareOutputsOptions {
  readonly goldenLabel: string;
  readonly candidateLabel: string;
  readonly concurrency: number;
}

type TypeVerdict = Pick<ComparisonResult, "status" | "differentTypeNames">;

/**
 * The output files of one case as compared (stored path, comparable text), and whether the
 * candidate stops schemas sharing an enum the way the golden did: by merging two enums of one name,
 * by reusing an enum of other values, or by intersecting two enums of one property to `never`.
 */
interface CaseFiles {
  readonly golden: CheckedText;
  readonly candidate: CheckedText;
  readonly isEnumSharingFixed: boolean;
}

/**
 * A changed golden type is a fix when the golden file does not compile, or lets schemas share an
 * enum that ours keeps apart (RC4 G8, RC5 G1), or intersects two enums that ours unifies (ADR-021,
 * 2026-11-16), and ours is no worse. A file TypeScript stops on counts as worse than any error
 * count, so ours may stop only where it does. The stored files are compiled: the question is
 * whether the golden output as generated compiles.
 */
async function changedTypesStatus(
  dependencies: CompareOutputsDependencies,
  { golden, candidate, isEnumSharingFixed }: CaseFiles,
): Promise<ComparisonResult["status"]> {
  const { outputCompiler: compiler, logger } = dependencies;
  if (compiler === undefined) {
    return ComparisonStatus.Different;
  }
  const goldenErrors = await countErrorsOrStop(compiler, logger, golden.path);
  if (goldenErrors === 0 && !isEnumSharingFixed) {
    return ComparisonStatus.Different;
  }
  const candidateErrors = await countErrorsOrStop(compiler, logger, candidate.path);
  return candidateErrors <= goldenErrors
    ? ComparisonStatus.GoldenInvalid
    : ComparisonStatus.Different;
}

/** The changed and added type names; null when TypeScript cannot finish the identity check. */
async function differentTypes(
  dependencies: CompareOutputsDependencies & { readonly typeChecker: TypeIdentityChecker },
  files: CaseFiles,
): Promise<TypeDifferences | null> {
  try {
    return await dependencies.typeChecker.findDifferentTypes(files.golden, files.candidate);
  } catch (error) {
    if (!isCheckerLimit(error)) {
      throw error;
    }
    const path = files.candidate.path;
    dependencies.logger.warn("checker_limit", { path, message: error.message });
    return null;
  }
}

/**
 * Added names are never forgiven, not even when the golden file does not compile: a fix that
 * renames on purpose is an intentional difference, so its golden text already has the new name.
 */
async function compareTypes(
  dependencies: CompareOutputsDependencies & { readonly typeChecker: TypeIdentityChecker },
  files: CaseFiles,
): Promise<TypeVerdict> {
  const differences = await differentTypes(dependencies, files);
  // Without the identity check every type may have changed; only the compile check can clear it.
  if (differences === null || differences.changed.length > 0) {
    const status = await changedTypesStatus(dependencies, files);
    return { status, differentTypeNames: differences?.changed ?? [] };
  }
  const { added } = differences;
  const status = added.length === 0 ? ComparisonStatus.TypeIdentical : ComparisonStatus.TypesAdded;
  return { status, differentTypeNames: added };
}

/** The status of a case whose golden or candidate run did not succeed; undefined when both did. */
function failedRunStatus(
  golden: GenerationResult,
  candidate: GenerationResult | undefined,
): ComparisonStatus | undefined {
  if (golden.status === GenerationStatus.TimedOut) {
    return ComparisonStatus.GoldenTimedOut;
  }
  if (golden.status !== GenerationStatus.Ok) {
    return ComparisonStatus.GoldenFailed;
  }
  if (candidate?.status === GenerationStatus.TimedOut) {
    return ComparisonStatus.CandidateTimedOut;
  }
  return candidate?.status === GenerationStatus.Ok ? undefined : ComparisonStatus.CandidateFailed;
}

function baseResult(golden: GenerationResult, speed: SpeedVerdict) {
  return {
    entryId: golden.entryId,
    optionSetId: golden.optionSetId,
    differentTypeNames: [],
    intentionalDifferenceIds: [],
    speed,
    typeCheckMs: 0,
  };
}

/** One case: its runs and the speed verdict of the candidate run. */
interface ComparedCase {
  readonly golden: GenerationResult;
  readonly candidate: GenerationResult | undefined;
  readonly speed: SpeedVerdict;
}

async function compareCase(
  dependencies: CompareOutputsDependencies,
  options: CompareOutputsOptions,
  { golden, candidate, speed }: ComparedCase,
): Promise<ComparisonResult> {
  const failed = failedRunStatus(golden, candidate);
  if (failed !== undefined || candidate === undefined) {
    const status = failed ?? ComparisonStatus.CandidateFailed;
    const base = baseResult(golden, speed);
    return { ...base, firstDifferentLine: null, differentLineCount: 0, status };
  }
  return compareOutputTexts(dependencies, options, { golden, candidate, speed });
}

async function compareOutputTexts(
  dependencies: CompareOutputsDependencies,
  options: CompareOutputsOptions,
  { golden, candidate, speed }: ComparedCase & { readonly candidate: GenerationResult },
): Promise<ComparisonResult> {
  const base = baseResult(golden, speed);
  const goldenText = await readOutput(dependencies.cache, options.goldenLabel, golden);
  const candidateText = await readOutput(dependencies.cache, options.candidateLabel, candidate);
  const texts = comparableTexts(goldenText, candidateText, dependencies.intentionalDifferences);
  const text = compareComparableTexts(texts);
  const lines = {
    firstDifferentLine: text.firstDifferentLine,
    differentLineCount: text.differentLineCount,
    intentionalDifferenceIds: text.intentionalDifferenceIds,
  };
  if (text.isIdentical) {
    return { ...base, ...lines, status: ComparisonStatus.Identical };
  }
  const { typeChecker } = dependencies;
  if (!typeChecker) {
    return { ...base, ...lines, status: ComparisonStatus.Different };
  }
  const startedAt = dependencies.monotonicClock();
  const verdict = await compareTypes(
    { ...dependencies, typeChecker },
    {
      golden: {
        path: dependencies.cache.resolve(
          outputPath(options.goldenLabel, golden.optionSetId, golden.entryId),
        ),
        text: texts.golden,
      },
      candidate: {
        path: dependencies.cache.resolve(
          outputPath(options.candidateLabel, candidate.optionSetId, candidate.entryId),
        ),
        text: texts.candidate,
      },
      isEnumSharingFixed:
        isEnumMergeFixed(goldenText, candidateText) ||
        isSharedEnumSplit(texts.golden, texts.candidate) ||
        isIntersectedEnumUnified(texts.golden, texts.candidate),
    },
  );
  const typeCheckMs = Math.round(dependencies.monotonicClock() - startedAt);
  return { ...base, ...lines, ...verdict, typeCheckMs };
}

/**
 * Compare every golden case with the candidate case of the same entry and option set
 * (ENGINEERING_PLAN 2.3 and 2.4). The golden results define the case list; a case the candidate did
 * not run counts as a failure.
 */
export async function compareOutputs(
  dependencies: CompareOutputsDependencies,
  options: CompareOutputsOptions,
): Promise<readonly ComparisonResult[]> {
  const goldenResults = await readGenerationResults(dependencies.cache, options.goldenLabel);
  const candidateResults = await readGenerationResults(dependencies.cache, options.candidateLabel);
  const candidatesByCase = new Map(candidateResults.map((result) => [caseKey(result), result]));
  const { goldenLabel, candidateLabel } = options;
  const remeasurements = await readSpeedRemeasurements(
    dependencies.cache,
    goldenLabel,
    candidateLabel,
  );

  const comparisons = await mapWithConcurrency(
    goldenResults,
    options.concurrency,
    async (golden) => {
      const candidate = candidatesByCase.get(caseKey(golden));
      const speed = caseSpeed(golden, candidate, remeasurements);
      const comparison = await compareCase(dependencies, options, { golden, candidate, speed });
      const log = isGateFailure(comparison) ? "warn" : "info";
      dependencies.logger[log]("comparison_finished", {
        entryId: comparison.entryId,
        optionSetId: comparison.optionSetId,
        status: comparison.status,
        differentLineCount: comparison.differentLineCount,
        speed: speed.speed,
      });
      logSlowerRun(dependencies.logger, golden, candidate, speed);
      return comparison;
    },
  );
  const path = comparisonResultsPath(options.goldenLabel, options.candidateLabel);
  await dependencies.cache.writeText(path, encodeJson(comparisons));
  return comparisons;
}
