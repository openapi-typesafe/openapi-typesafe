import { type GenerationResult, GenerationStatus } from "./run-result.ts";

/**
 * The speed rule of the gate (ADR-038, 2026-11-23). Both runs of a case run on the same runner in
 * the same job, so their ratio does not depend on the runner. Runs of the golden shorter than
 * `SPEED_RULE_MIN_GOLDEN_MS` are left out: there, start-up time and noise decide the ratio.
 */
export const SPEED_RULE_MIN_GOLDEN_MS = 10_000;
/** A candidate slower than this many times the golden fails the gate (`candidate-too-slow`). */
export const TOO_SLOW_RATIO = 2;
/** A candidate slower than this many times the golden is listed as a warning in the report. */
export const SLOWER_WARNING_RATIO = 1.25;

export const GenerationSpeed = {
  /** Not compared (a run failed, or the golden run is too short), or within the warning ratio. */
  NotSlower: "not-slower",
  Slower: "slower",
  TooSlow: "too-slow",
} as const;

export type GenerationSpeed = (typeof GenerationSpeed)[keyof typeof GenerationSpeed];

/** How the candidate run of a case compares with the golden run by duration. */
export function compareGenerationSpeed(
  golden: GenerationResult,
  candidate: GenerationResult,
): GenerationSpeed {
  const isMeasured =
    golden.status === GenerationStatus.Ok &&
    candidate.status === GenerationStatus.Ok &&
    golden.durationMs >= SPEED_RULE_MIN_GOLDEN_MS;
  if (!isMeasured) {
    return GenerationSpeed.NotSlower;
  }
  const ratio = candidate.durationMs / golden.durationMs;
  if (ratio > TOO_SLOW_RATIO) {
    return GenerationSpeed.TooSlow;
  }
  return ratio > SLOWER_WARNING_RATIO ? GenerationSpeed.Slower : GenerationSpeed.NotSlower;
}
