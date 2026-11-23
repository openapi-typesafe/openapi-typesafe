import { compareGenerationSpeed, GenerationSpeed } from "../../domain/generation-speed.ts";
import type { IntentionalDifference } from "../../domain/intentional-differences.ts";
import { isIntersectedEnumUnified } from "../../domain/intersected-enums.ts";
import { isEnumMergeFixed } from "../../domain/merged-enums.ts";
import {
  type ComparisonResult,
  ComparisonStatus,
  type GenerationResult,
  GenerationStatus,
  isComparisonMismatch,
  isGateFailure,
} from "../../domain/run-result.ts";
import { isSharedEnumSplit } from "../../domain/shared-enums.ts";
import { comparableTexts, compareComparableTexts } from "../../domain/text-comparison.ts";
import { encodeJson } from "../codecs.ts";
import { mapWithConcurrency } from "../concurrency.ts";
import { countErrorsOrStop, isCheckerLimit } from "../error-counts.ts";
import { comparisonResultsPath, outputPath } from "../layout.ts";
import type {
  FileStore,
  Logger,
  OutputCompiler,
  TypeDifferences,
  TypeIdentityChecker,
} from "../ports.ts";
import { caseKey, readGenerationResults, readOutput } from "../stored-outputs.ts";

export interface CompareOutputsDependencies {
  readonly cache: FileStore;
  readonly logger: Logger;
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
 * The output files of one case, and whether the candidate stops schemas sharing an enum the way the
 * golden did: by merging two enums of one name, by reusing an enum of other values, or by
 * intersecting two enums of one property to `never`.
 */
interface CasePaths {
  readonly goldenPath: string;
  readonly candidatePath: string;
  readonly isEnumSharingFixed: boolean;
}

/**
 * A changed or added name is a fix when the golden file does not compile, or lets schemas share an
 * enum that ours keeps apart (RC4 G8, RC5 G1), or intersects two enums that ours unifies (ADR-021,
 * 2026-11-16), and ours is no worse. A file TypeScript stops on counts as worse than any error
 * count, so ours may stop only where it does. Added names count since values are compared
 * (2026-11-23): a golden `export const 200_OKValues` does not parse as a name, so the valid
 * `value200_OKValues` of ours is only added.
 */
async function isGoldenInvalidFix(
  dependencies: CompareOutputsDependencies,
  { goldenPath, candidatePath, isEnumSharingFixed }: CasePaths,
): Promise<boolean> {
  const { outputCompiler: compiler, logger } = dependencies;
  if (compiler === undefined) {
    return false;
  }
  const goldenErrors = await countErrorsOrStop(compiler, logger, goldenPath);
  if (goldenErrors === 0 && !isEnumSharingFixed) {
    return false;
  }
  const candidateErrors = await countErrorsOrStop(compiler, logger, candidatePath);
  return candidateErrors <= goldenErrors;
}

/** The changed and added type names; null when TypeScript cannot finish the identity check. */
async function differentTypes(
  dependencies: CompareOutputsDependencies & { readonly typeChecker: TypeIdentityChecker },
  goldenPath: string,
  candidatePath: string,
): Promise<TypeDifferences | null> {
  try {
    return await dependencies.typeChecker.findDifferentTypes(goldenPath, candidatePath);
  } catch (error) {
    if (!isCheckerLimit(error)) {
      throw error;
    }
    dependencies.logger.warn("checker_limit", { path: candidatePath, message: error.message });
    return null;
  }
}

async function compareTypes(
  dependencies: CompareOutputsDependencies & { readonly typeChecker: TypeIdentityChecker },
  paths: CasePaths,
): Promise<TypeVerdict> {
  const differences = await differentTypes(dependencies, paths.goldenPath, paths.candidatePath);
  // Without the identity check every type may have changed; only the compile check can clear it.
  if (differences === null || differences.changed.length > 0) {
    const isFix = await isGoldenInvalidFix(dependencies, paths);
    const status = isFix ? ComparisonStatus.GoldenInvalid : ComparisonStatus.Different;
    return { status, differentTypeNames: differences?.changed ?? [] };
  }
  const { added } = differences;
  if (added.length === 0) {
    return { status: ComparisonStatus.TypeIdentical, differentTypeNames: [] };
  }
  const isFix = await isGoldenInvalidFix(dependencies, paths);
  const status = isFix ? ComparisonStatus.GoldenInvalid : ComparisonStatus.TypesAdded;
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

/** A matching case whose candidate run is too slow against the golden run fails as too slow. */
function applySpeedRule(
  comparison: ComparisonResult,
  golden: GenerationResult,
  candidate: GenerationResult,
): ComparisonResult {
  const isTooSlow = compareGenerationSpeed(golden, candidate) === GenerationSpeed.TooSlow;
  return isTooSlow && !isComparisonMismatch(comparison.status)
    ? { ...comparison, status: ComparisonStatus.CandidateTooSlow }
    : comparison;
}

/** A warning for a candidate run slower than `SLOWER_WARNING_RATIO` times the golden run. */
function logSlowerRun(
  logger: Logger,
  golden: GenerationResult,
  candidate: GenerationResult | undefined,
): void {
  if (candidate === undefined) {
    return;
  }
  const speed = compareGenerationSpeed(golden, candidate);
  if (speed !== GenerationSpeed.NotSlower) {
    logger.warn("generation_slower_than_golden", {
      entryId: golden.entryId,
      optionSetId: golden.optionSetId,
      goldenMs: golden.durationMs,
      candidateMs: candidate.durationMs,
    });
  }
}

function baseResult(golden: GenerationResult) {
  return {
    entryId: golden.entryId,
    optionSetId: golden.optionSetId,
    differentTypeNames: [],
    intentionalDifferenceIds: [],
  };
}

async function compareCase(
  dependencies: CompareOutputsDependencies,
  options: CompareOutputsOptions,
  golden: GenerationResult,
  candidate: GenerationResult | undefined,
): Promise<ComparisonResult> {
  const failed = failedRunStatus(golden, candidate);
  if (failed !== undefined || candidate === undefined) {
    const status = failed ?? ComparisonStatus.CandidateFailed;
    return { ...baseResult(golden), firstDifferentLine: null, differentLineCount: 0, status };
  }
  const comparison = await compareOutputTexts(dependencies, options, golden, candidate);
  return applySpeedRule(comparison, golden, candidate);
}

async function compareOutputTexts(
  dependencies: CompareOutputsDependencies,
  options: CompareOutputsOptions,
  golden: GenerationResult,
  candidate: GenerationResult,
): Promise<ComparisonResult> {
  const base = baseResult(golden);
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
  const verdict = await compareTypes(
    { ...dependencies, typeChecker },
    {
      goldenPath: dependencies.cache.resolve(
        outputPath(options.goldenLabel, golden.optionSetId, golden.entryId),
      ),
      candidatePath: dependencies.cache.resolve(
        outputPath(options.candidateLabel, candidate.optionSetId, candidate.entryId),
      ),
      isEnumSharingFixed:
        isEnumMergeFixed(goldenText, candidateText) ||
        isSharedEnumSplit(texts.golden, texts.candidate) ||
        isIntersectedEnumUnified(texts.golden, texts.candidate),
    },
  );
  return { ...base, ...lines, ...verdict };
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

  const comparisons = await mapWithConcurrency(
    goldenResults,
    options.concurrency,
    async (golden) => {
      const candidate = candidatesByCase.get(caseKey(golden));
      const comparison = await compareCase(dependencies, options, golden, candidate);
      const log = isGateFailure(comparison.status) ? "warn" : "info";
      dependencies.logger[log]("comparison_finished", {
        entryId: comparison.entryId,
        optionSetId: comparison.optionSetId,
        status: comparison.status,
        differentLineCount: comparison.differentLineCount,
      });
      logSlowerRun(dependencies.logger, golden, candidate);
      return comparison;
    },
  );
  const path = comparisonResultsPath(options.goldenLabel, options.candidateLabel);
  await dependencies.cache.writeText(path, encodeJson(comparisons));
  return comparisons;
}
