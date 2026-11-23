import {
  type DependentResult,
  type DependentsSummary,
  summarizeDependents,
} from "../domain/dependent-result.ts";
import { isComparisonTooSlow } from "../domain/gate-failure.ts";
import {
  compareGenerationSpeed,
  GenerationSpeed,
  type RemeasureSkipReason,
  type SpeedMeasurement,
} from "../domain/generation-speed.ts";
import type { IntentionalDifference } from "../domain/intentional-differences.ts";
import { compareOrdinal } from "../domain/ordering.ts";
import {
  type ComparisonResult,
  ComparisonStatus,
  type ComparisonSummary,
  type GenerationResult,
  summarizeComparisons,
} from "../domain/run-result.ts";

/**
 * Failures that share the first line of the generator error, for example one unsupported keyword.
 */
export interface FailureGroup {
  readonly status: ComparisonStatus;
  readonly reason: string;
  readonly caseCount: number;
  /** A few `optionSetId/entryId` examples; the JSON report keeps the full case list. */
  readonly examples: readonly string[];
}

/** A case whose candidate run took longer than the golden's by the warning ratio or more. */
export interface SlowerRun {
  readonly case: string;
  readonly goldenMs: number;
  readonly candidateMs: number;
  /** The sequential re-measurement of a first measurement that was too slow; null otherwise. */
  readonly remeasurement: SpeedMeasurement | null;
  /** Why a too-slow case was not re-measured; null when it was, or did not need to be. */
  readonly skipReason: RemeasureSkipReason | null;
  /** Whether the case fails the gate as too slow (`SpeedVerdict`). */
  readonly isTooSlow: boolean;
}

/** An intentional difference of the catalog and the cases whose golden text it rewrote. */
export interface IntentionalDifferenceUse {
  readonly id: string;
  readonly issues: readonly string[];
  readonly description: string;
  readonly caseCount: number;
  readonly examples: readonly string[];
}

export interface CompatibilityReport {
  readonly goldenLabel: string;
  readonly candidateLabel: string;
  readonly generatedAt: string;
  readonly summary: ComparisonSummary;
  readonly byOptionSet: Readonly<Record<string, ComparisonSummary>>;
  readonly failureGroups: readonly FailureGroup[];
  readonly intentionalDifferences: readonly IntentionalDifferenceUse[];
  /** Warnings: candidate runs slower than the golden's (`GenerationSpeed`), slowest ratio first. */
  readonly slowerRuns: readonly SlowerRun[];
  /** Real projects of ENGINEERING_PLAN 8.4; null when the `dependents` command has not run. */
  readonly dependents: DependentsReport | null;
  readonly comparisons: readonly ComparisonResult[];
}

export interface DependentsReport {
  readonly summary: DependentsSummary;
  readonly results: readonly DependentResult[];
}

export interface ReportInput {
  readonly goldenLabel: string;
  readonly candidateLabel: string;
  readonly generatedAt: Date;
  readonly comparisons: readonly ComparisonResult[];
  readonly goldenResults: readonly GenerationResult[];
  readonly candidateResults: readonly GenerationResult[];
  /** The catalog the comparison used; every entry is listed, also when it applied nowhere. */
  readonly intentionalDifferences: readonly IntentionalDifference[];
  /** Results of the last `dependents` run; absent when it has not run. */
  readonly dependents?: readonly DependentResult[];
}

const EXAMPLE_COUNT = 5;
const DIFFERENT_TYPES_REASON = "exported types differ";
const DIFFERENT_TEXT_REASON = "text differs (types not checked)";
const TYPES_ADDED_REASON = "every golden type kept; new exported types";
const GOLDEN_INVALID_REASON = "golden output does not compile; candidate has no more errors";
const UNKNOWN_REASON = "no error output";
const MS_PER_SECOND = 1000;

const caseKey = (result: { optionSetId: string; entryId: string }): string =>
  `${result.optionSetId}/${result.entryId}`;

/** The generation results of both labels by `caseKey`. */
interface CaseRuns {
  readonly golden: ReadonlyMap<string, GenerationResult>;
  readonly candidate: ReadonlyMap<string, GenerationResult>;
}

function firstLine(text: string): string {
  return text.split("\n")[0]?.trim() || UNKNOWN_REASON;
}

/** The reason of a timeout, from what the run recorded: its limit and how often it was started. */
function timeoutReason(run: GenerationResult | undefined): string {
  if (run === undefined) {
    return UNKNOWN_REASON;
  }
  const seconds = Math.round(run.timeLimitMs / MS_PER_SECOND);
  return `hit the time limit of ${seconds} s on every attempt (attempts: ${run.attemptCount})`;
}

function reasonOf(comparison: ComparisonResult, runs: CaseRuns): string | undefined {
  const key = caseKey(comparison);
  switch (comparison.status) {
    case ComparisonStatus.Identical:
    case ComparisonStatus.TypeIdentical:
      return undefined;
    case ComparisonStatus.TypesAdded:
      return TYPES_ADDED_REASON;
    case ComparisonStatus.GoldenInvalid:
      return GOLDEN_INVALID_REASON;
    case ComparisonStatus.Different:
      return comparison.differentTypeNames.length > 0
        ? DIFFERENT_TYPES_REASON
        : DIFFERENT_TEXT_REASON;
    case ComparisonStatus.GoldenTimedOut:
      return timeoutReason(runs.golden.get(key));
    case ComparisonStatus.CandidateTimedOut:
      return timeoutReason(runs.candidate.get(key));
    case ComparisonStatus.GoldenFailed:
      return firstLine(runs.golden.get(key)?.errorExcerpt ?? "");
    case ComparisonStatus.CandidateFailed:
      return firstLine(runs.candidate.get(key)?.errorExcerpt ?? "");
  }
}

function groupFailures(input: ReportInput): FailureGroup[] {
  const runs = {
    golden: new Map(input.goldenResults.map((result) => [caseKey(result), result])),
    candidate: new Map(input.candidateResults.map((result) => [caseKey(result), result])),
  };
  const groups = new Map<string, { status: ComparisonStatus; reason: string; cases: string[] }>();
  for (const comparison of input.comparisons) {
    const reason = reasonOf(comparison, runs);
    if (reason === undefined) {
      continue;
    }
    const key = `${comparison.status}:${reason}`;
    const group = groups.get(key) ?? { status: comparison.status, reason, cases: [] };
    group.cases.push(caseKey(comparison));
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ status, reason, cases }) => ({
      status,
      reason,
      caseCount: cases.length,
      examples: cases.slice(0, EXAMPLE_COUNT),
    }))
    .sort(
      (left, right) =>
        right.caseCount - left.caseCount ||
        compareOrdinal(left.status, right.status) ||
        compareOrdinal(left.reason, right.reason),
    );
}

function describeIntentionalDifferences(input: ReportInput): IntentionalDifferenceUse[] {
  return input.intentionalDifferences.map((difference) => {
    const cases = input.comparisons
      .filter((comparison) => comparison.intentionalDifferenceIds.includes(difference.id))
      .map(caseKey);
    return {
      id: difference.id,
      issues: difference.issues,
      description: difference.description,
      caseCount: cases.length,
      examples: cases.slice(0, EXAMPLE_COUNT),
    };
  });
}

function findSlowerRuns(input: ReportInput): SlowerRun[] {
  const candidates = new Map(input.candidateResults.map((result) => [caseKey(result), result]));
  const comparisons = new Map(input.comparisons.map((result) => [caseKey(result), result]));
  return input.goldenResults
    .flatMap((golden) => {
      const key = caseKey(golden);
      const candidate = candidates.get(key);
      const isSlower =
        candidate !== undefined &&
        compareGenerationSpeed(golden, candidate) !== GenerationSpeed.NotSlower;
      if (!isSlower) {
        return [];
      }
      const comparison = comparisons.get(key);
      const run = { case: key, goldenMs: golden.durationMs, candidateMs: candidate.durationMs };
      return [
        {
          ...run,
          remeasurement: comparison?.speed.remeasurement ?? null,
          skipReason: comparison?.speed.skipReason ?? null,
          isTooSlow: comparison !== undefined && isComparisonTooSlow(comparison),
        },
      ];
    })
    .sort((left, right) => right.candidateMs / right.goldenMs - left.candidateMs / left.goldenMs);
}

function summarizeByOptionSet(
  comparisons: readonly ComparisonResult[],
): Record<string, ComparisonSummary> {
  const byOptionSet = Map.groupBy(comparisons, (comparison) => comparison.optionSetId);
  const sortedIds = [...byOptionSet.keys()].sort();
  return Object.fromEntries(
    sortedIds.map((id) => [id, summarizeComparisons(byOptionSet.get(id) ?? [])]),
  );
}

/**
 * Build the report data (ENGINEERING_PLAN 2.5). Pure: the same input always gives the same report.
 */
export function buildCompatibilityReport(input: ReportInput): CompatibilityReport {
  return {
    goldenLabel: input.goldenLabel,
    candidateLabel: input.candidateLabel,
    generatedAt: input.generatedAt.toISOString(),
    summary: summarizeComparisons(input.comparisons),
    byOptionSet: summarizeByOptionSet(input.comparisons),
    failureGroups: groupFailures(input),
    intentionalDifferences: describeIntentionalDifferences(input),
    slowerRuns: findSlowerRuns(input),
    dependents:
      input.dependents === undefined
        ? null
        : { summary: summarizeDependents(input.dependents), results: input.dependents },
    comparisons: input.comparisons,
  };
}
