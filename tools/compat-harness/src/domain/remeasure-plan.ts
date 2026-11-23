import { compareGenerationSpeed, GenerationSpeed, speedRatio } from "./generation-speed.ts";
import type { GenerationResult } from "./run-result.ts";

/** The golden and the candidate run of one case. */
export interface CaseRuns {
  readonly golden: GenerationResult;
  readonly candidate: GenerationResult;
}

/**
 * The too-slow cases of one document, the highest first ratio first (input order on a tie).
 * `remeasure` runs them again in this order and stops at the first one the second run confirms:
 * the gate fails on that case anyway, so the others need no second run (ADR-038, 2026-11-23).
 */
export interface DocumentRemeasurement {
  readonly entryId: string;
  readonly cases: readonly CaseRuns[];
}

const ratioOf = ({ golden, candidate }: CaseRuns): number =>
  speedRatio({ goldenMs: golden.durationMs, candidateMs: candidate.durationMs });

/** The documents with a too-slow case, in the order of their first such case. */
export function planRemeasurements(runs: readonly CaseRuns[]): DocumentRemeasurement[] {
  const byDocument = new Map<string, CaseRuns[]>();
  for (const caseRuns of runs) {
    if (compareGenerationSpeed(caseRuns.golden, caseRuns.candidate) === GenerationSpeed.TooSlow) {
      const entryId = caseRuns.golden.entryId;
      byDocument.set(entryId, [...(byDocument.get(entryId) ?? []), caseRuns]);
    }
  }
  return [...byDocument].map(([entryId, cases]) => ({
    entryId,
    cases: cases.toSorted((left, right) => ratioOf(right) - ratioOf(left)),
  }));
}
