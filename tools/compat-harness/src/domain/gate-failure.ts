import { GenerationSpeed } from "./generation-speed.ts";
import { type ComparisonResult, isComparisonMatch } from "./run-result.ts";

/** Whether the candidate run of a case is too slow against the golden run (`SpeedVerdict`). */
export function isComparisonTooSlow(comparison: ComparisonResult): boolean {
  return comparison.speed.speed === GenerationSpeed.TooSlow;
}

/** Whether a case fails the release gate in any way: mismatch, timeout or too slow. */
export function isGateFailure(comparison: ComparisonResult): boolean {
  return !isComparisonMatch(comparison.status) || isComparisonTooSlow(comparison);
}
