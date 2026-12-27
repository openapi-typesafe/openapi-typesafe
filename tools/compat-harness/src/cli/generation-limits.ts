import { referenceDurations } from "../application/reference-durations.ts";
import { readGenerationResults } from "../application/stored-outputs.ts";
import { buildOptInOptionSets } from "../domain/option-matrix.ts";
import type { TimeLimitPolicy } from "../domain/time-limits.ts";
import type { HarnessContainer } from "./container.ts";
import { HARNESS_DEFAULTS } from "./settings.ts";

/** `--timeout-ms` gives every run that limit; otherwise the limits come from the reference. */
export function generatorTimeLimits(timeoutMs: number | undefined): TimeLimitPolicy {
  if (timeoutMs === undefined) {
    return HARNESS_DEFAULTS.generatorTimeLimits;
  }
  return { fallbackMs: timeoutMs, minimumMs: timeoutMs, referenceFactor: 0 };
}

/** The reference label's run durations; none without `--reference`. */
export async function readReferenceDurations(
  container: HarnessContainer,
): Promise<Map<string, number>> {
  const { reference } = container.settings;
  if (reference === undefined) {
    return new Map();
  }
  const results = await readGenerationResults(container.cache, reference);
  return referenceDurations(results, buildOptInOptionSets());
}
