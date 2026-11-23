import {
  compareGenerationSpeed,
  confirmGenerationSpeed,
  GenerationSpeed,
  NOT_SLOWER,
  type SpeedMeasurement,
  type SpeedVerdict,
} from "../domain/generation-speed.ts";
import type { GenerationResult } from "../domain/run-result.ts";
import { decodeSpeedRemeasurements } from "./codecs.ts";
import { speedRemeasurementsPath } from "./layout.ts";
import type { FileStore, Logger } from "./ports.ts";
import { caseKey } from "./stored-outputs.ts";

/** The re-measurements of `remeasure` by `caseKey`; none when it did not run. */
export async function readSpeedRemeasurements(
  cache: FileStore,
  goldenLabel: string,
  candidateLabel: string,
): Promise<ReadonlyMap<string, SpeedMeasurement>> {
  const text = await cache.readText(speedRemeasurementsPath(goldenLabel, candidateLabel));
  const remeasurements = text === undefined ? [] : decodeSpeedRemeasurements(text);
  // Only the durations: the case is the key, and the stored comparison carries no copy of it.
  return new Map(
    remeasurements.map(({ goldenMs, candidateMs, ...key }) => [
      caseKey(key),
      { goldenMs, candidateMs },
    ]),
  );
}

/** The speed verdict of a case: its first measurement, confirmed by a re-measurement if any. */
export function caseSpeed(
  golden: GenerationResult,
  candidate: GenerationResult | undefined,
  remeasurements: ReadonlyMap<string, SpeedMeasurement>,
): SpeedVerdict {
  if (candidate === undefined) {
    return NOT_SLOWER;
  }
  const first = compareGenerationSpeed(golden, candidate);
  return confirmGenerationSpeed(first, remeasurements.get(caseKey(golden)));
}

/** A warning for a candidate run slower than `SLOWER_WARNING_RATIO` times the golden run. */
export function logSlowerRun(
  logger: Logger,
  golden: GenerationResult,
  candidate: GenerationResult | undefined,
  verdict: SpeedVerdict,
): void {
  if (candidate === undefined) {
    return;
  }
  if (compareGenerationSpeed(golden, candidate) !== GenerationSpeed.NotSlower) {
    logger.warn("generation_slower_than_golden", {
      entryId: golden.entryId,
      optionSetId: golden.optionSetId,
      goldenMs: golden.durationMs,
      candidateMs: candidate.durationMs,
      speed: verdict.speed,
      remeasuredGoldenMs: verdict.remeasurement?.goldenMs ?? null,
      remeasuredCandidateMs: verdict.remeasurement?.candidateMs ?? null,
    });
  }
}
