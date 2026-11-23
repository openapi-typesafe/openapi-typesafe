import { HarnessError, HarnessErrorCode } from "../../domain/errors.ts";
import { isComparisonTooSlow, isComparisonTooSlowUnmeasured } from "../../domain/gate-failure.ts";
import {
  isOptInRegression,
  isOptInTimeout,
  type OptInCheckResult,
} from "../../domain/opt-in-check.ts";
import {
  type ComparisonResult,
  type ComparisonStatus,
  isComparisonMismatch,
  isComparisonTimeout,
} from "../../domain/run-result.ts";
import { decodeComparisonResults, decodeOptInResults } from "../codecs.ts";
import { comparisonResultsPath, optInResultsPath } from "../layout.ts";
import type { FileStore } from "../ports.ts";

export interface CheckGateOptions {
  readonly goldenLabel: string;
  readonly candidateLabel: string;
  /** The label whose opt-in results are checked too; absent: none. */
  readonly optInLabel?: string;
}

export interface GateCount {
  readonly caseCount: number;
  /** Mismatches or regressions: the output is wrong. */
  readonly failureCount: number;
  /** Runs that hit the time limit: a resource problem, reported apart from failures. */
  readonly timedOutCount: number;
}

export interface ComparisonGateCount extends GateCount {
  /** Cases whose candidate run is too slow against the golden run, after the re-measurement. */
  readonly tooSlowCount: number;
  /** Of those, the cases `remeasure` did not run again because its budget was spent. */
  readonly budgetSkippedCount: number;
}

export interface GateVerdict {
  /** Cases of the comparison and how many of them fail, by kind. */
  readonly comparison: ComparisonGateCount;
  /** Opt-in cases and how many of them are regressions; null when no opt-in label was given. */
  readonly optIn: GateCount | null;
  readonly isPassed: boolean;
}

async function readRequired(cache: FileStore, path: string): Promise<string> {
  const text = await cache.readText(path);
  if (text === undefined) {
    const message = `Missing ${path}; run compare (and check-opt-in) or merge first`;
    throw new HarnessError(HarnessErrorCode.StoredFileInvalid, message);
  }
  return text;
}

/** The gate counts of comparison results; the `compare` command and the gate share them. */
export function countComparisonGate(comparisons: readonly ComparisonResult[]): ComparisonGateCount {
  const count = (isCounted: (status: ComparisonStatus) => boolean): number =>
    comparisons.filter((result) => isCounted(result.status)).length;
  return {
    caseCount: comparisons.length,
    failureCount: count(isComparisonMismatch),
    timedOutCount: count(isComparisonTimeout),
    // Apart from the status: a case can match and still be too slow, or differ and be too slow.
    tooSlowCount: comparisons.filter(isComparisonTooSlow).length,
    budgetSkippedCount: comparisons.filter(isComparisonTooSlowUnmeasured).length,
  };
}

/** The gate counts of opt-in checks; the `check-opt-in` command and the gate share them. */
export function countOptInGate(checks: readonly OptInCheckResult[]): GateCount {
  return {
    caseCount: checks.length,
    failureCount: checks.filter((check) => isOptInRegression(check.status)).length,
    timedOutCount: checks.filter((check) => isOptInTimeout(check.status)).length,
  };
}

/** Whether a count has no failure of any kind. */
export function isGateCountClean(count: GateCount | ComparisonGateCount): boolean {
  const tooSlowCount = "tooSlowCount" in count ? count.tooSlowCount : 0;
  return count.failureCount === 0 && count.timedOutCount === 0 && tooSlowCount === 0;
}

async function countOptInRegressions(cache: FileStore, label: string): Promise<GateCount> {
  return countOptInGate(decodeOptInResults(await readRequired(cache, optInResultsPath(label))));
}

/**
 * The release gate over stored results, for runs whose compare and check-opt-in ran in other jobs
 * (ADR-038): no mismatch of the candidate against the golden label, no opt-in regression, no run
 * that timed out, and no candidate run too slow against the golden run. The same rules as the exit
 * codes of `compare` and `check-opt-in`.
 */
export async function checkGate(cache: FileStore, options: CheckGateOptions): Promise<GateVerdict> {
  const path = comparisonResultsPath(options.goldenLabel, options.candidateLabel);
  const comparisons = decodeComparisonResults(await readRequired(cache, path));
  const comparison = countComparisonGate(comparisons);
  const optIn =
    options.optInLabel === undefined
      ? null
      : await countOptInRegressions(cache, options.optInLabel);
  const isPassed = isGateCountClean(comparison) && (optIn === null || isGateCountClean(optIn));
  return { comparison, optIn, isPassed };
}
