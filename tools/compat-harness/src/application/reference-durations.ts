import type { OptInOptionSet } from "../domain/option-matrix.ts";
import { type GenerationResult, GenerationStatus } from "../domain/run-result.ts";
import { caseKey } from "./stored-outputs.ts";

/**
 * Durations of the successful runs of a reference label (the golden generator), by `caseKey`, for
 * `caseTimeLimitMs`. An opt-in option set gets the reference run of its baseline option set on the
 * same entry: the golden generator has no opt-in flags, and the baseline is the same work without
 * the flag.
 */
export function referenceDurations(
  reference: readonly GenerationResult[],
  optInOptionSets: readonly OptInOptionSet[],
): Map<string, number> {
  const durations = new Map<string, number>();
  for (const result of reference) {
    if (result.status !== GenerationStatus.Ok) {
      continue;
    }
    durations.set(caseKey(result), result.durationMs);
    for (const optInOptionSet of optInOptionSets) {
      if (optInOptionSet.baselineOptionSetId === result.optionSetId) {
        const key = caseKey({ optionSetId: optInOptionSet.id, entryId: result.entryId });
        durations.set(key, result.durationMs);
      }
    }
  }
  return durations;
}
