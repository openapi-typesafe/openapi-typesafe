import { GenerationSpeed, RemeasureSkipReason } from "./generation-speed.ts";
import { type ComparisonResult, isComparisonMatch } from "./run-result.ts";

/** Whether the candidate run of a case is too slow against the golden run (`SpeedVerdict`). */
export function isComparisonTooSlow(comparison: ComparisonResult): boolean {
  return comparison.speed.speed === GenerationSpeed.TooSlow;
}

/**
 * Whether a too-slow case was left without a second run because `remeasure` had spent its budget:
 * it fails on its first measurement alone, so the gate and the report count it on its own. Only a
 * too-slow verdict has a skip reason (`confirmGenerationSpeed`).
 */
export function isComparisonTooSlowUnmeasured(comparison: ComparisonResult): boolean {
  return comparison.speed.skipReason === RemeasureSkipReason.BudgetSpent;
}

/** Whether a case fails the release gate in any way: mismatch, timeout or too slow. */
export function isGateFailure(comparison: ComparisonResult): boolean {
  return !isComparisonMatch(comparison.status) || isComparisonTooSlow(comparison);
}
