import type { CorpusEntryId } from "./corpus-entry.ts";
import { type GenerationResult, GenerationStatus } from "./run-result.ts";

/**
 * The speed rule of the gate (ADR-038, 2026-11-23). Runs of the golden shorter than
 * `SPEED_RULE_MIN_GOLDEN_MS` are left out: there, start-up time and noise decide the ratio.
 */
export const SPEED_RULE_MIN_GOLDEN_MS = 10_000;
/** A candidate slower than this many times the golden fails the gate, once re-measured. */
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

/** The durations of one golden run and one candidate run of the same case. */
export interface SpeedMeasurement {
  readonly goldenMs: number;
  readonly candidateMs: number;
}

/** The re-measurement of one case (`remeasure`). */
export interface SpeedRemeasurement extends SpeedMeasurement {
  readonly entryId: CorpusEntryId;
  readonly optionSetId: string;
}

/** Why `remeasure` left a too-slow case without a second run; the case keeps its first verdict. */
export const RemeasureSkipReason = {
  /** The re-runs have spent the budget. */
  BudgetSpent: "budget-spent",
  /** A case of the document stayed too slow or could not be measured: the gate fails anyway. */
  DocumentConfirmed: "document-confirmed",
} as const;

export type RemeasureSkipReason = (typeof RemeasureSkipReason)[keyof typeof RemeasureSkipReason];

/** A too-slow case that `remeasure` did not run again. */
export interface SkippedRemeasurement {
  readonly entryId: CorpusEntryId;
  readonly optionSetId: string;
  readonly skipReason: RemeasureSkipReason;
}

/** What `remeasure` stores for one case: its second measurement, or why it has none. */
export type StoredRemeasurement = SpeedRemeasurement | SkippedRemeasurement;

/** The second run of a case as the gate reads it: its durations, or why it was not run. */
export type SecondRun = SpeedMeasurement | RemeasureSkipReason;

/**
 * The speed of a case as the gate reads it. `remeasurement` is the sequential run of both
 * generators alone (`remeasure`), taken only when the first measurement was too slow;
 * `skipReason` says why a too-slow case has none.
 */
export interface SpeedVerdict {
  readonly speed: GenerationSpeed;
  readonly remeasurement: SpeedMeasurement | null;
  readonly skipReason: RemeasureSkipReason | null;
}

export const NOT_SLOWER: SpeedVerdict = {
  speed: GenerationSpeed.NotSlower,
  remeasurement: null,
  skipReason: null,
};

/** The candidate run's duration as a multiple of the golden run's. */
export function speedRatio({ goldenMs, candidateMs }: SpeedMeasurement): number {
  return candidateMs / goldenMs;
}

function speedOfRatio(measurement: SpeedMeasurement): GenerationSpeed {
  const ratio = speedRatio(measurement);
  if (ratio > TOO_SLOW_RATIO) {
    return GenerationSpeed.TooSlow;
  }
  return ratio > SLOWER_WARNING_RATIO ? GenerationSpeed.Slower : GenerationSpeed.NotSlower;
}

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
  return speedOfRatio({ goldenMs: golden.durationMs, candidateMs: candidate.durationMs });
}

/**
 * The verdict of a case: a first measurement that is too slow stands only when the re-measurement
 * is too slow as well, or missing (no re-measurement clears a case it did not see). The first runs
 * share the runner with other generator runs, so one noisy night can double a ratio; the
 * re-measurement runs the pair alone.
 */
export function confirmGenerationSpeed(
  first: GenerationSpeed,
  secondRun: SecondRun | undefined,
): SpeedVerdict {
  if (first !== GenerationSpeed.TooSlow || secondRun === undefined) {
    return { speed: first, remeasurement: null, skipReason: null };
  }
  if (typeof secondRun === "string") {
    return { speed: first, remeasurement: null, skipReason: secondRun };
  }
  return { speed: speedOfRatio(secondRun), remeasurement: secondRun, skipReason: null };
}
