import { type GenerationResult, GenerationStatus } from "./run-result.ts";

/**
 * How long one generator run may take (ADR-038, 2026-11-23). A run with a reference (the golden
 * run of the same case, earlier in the same job, so on the same runner) gets `referenceFactor`
 * times the reference's duration, at least `minimumMs`: a slow machine slows both, the factor
 * leaves room for the other runs beside each, and a candidate that became much slower than the
 * golden hits the limit instead of hiding in headroom.
 * A run without a reference (the golden runs themselves) gets `fallbackMs`.
 */
export interface TimeLimitPolicy {
  readonly fallbackMs: number;
  readonly minimumMs: number;
  readonly referenceFactor: number;
}

/** The time limit of one run; `referenceMs` is the reference run's duration, if there is one. */
export function caseTimeLimitMs(policy: TimeLimitPolicy, referenceMs: number | undefined): number {
  if (referenceMs === undefined) {
    return policy.fallbackMs;
  }
  return Math.max(policy.minimumMs, Math.ceil(policy.referenceFactor * referenceMs));
}

/**
 * Share of its time limit above which a successful run is reported as near the limit. A limit of
 * three times the reference makes this twice the reference, where the speed gate starts
 * (`TOO_SLOW_RATIO`): a third would flag every run merely slower than its reference, which is most
 * runs (median ratio 1.35 on 2026-11-23). For runs the speed gate does not see (opt-in sets,
 * golden runs, short references under the minimum limit) it is the only early warning.
 */
export const NEAR_TIMEOUT_SHARE = 2 / 3;

/** Whether a successful run took more than `NEAR_TIMEOUT_SHARE` of its own time limit. */
export function isNearTimeout(result: GenerationResult): boolean {
  return (
    result.status === GenerationStatus.Ok &&
    result.durationMs > result.timeLimitMs * NEAR_TIMEOUT_SHARE
  );
}
