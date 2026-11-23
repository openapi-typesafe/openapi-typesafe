import { describe, expect, it } from "vitest";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import {
  compareGenerationSpeed,
  confirmGenerationSpeed,
  GenerationSpeed,
  RemeasureSkipReason,
} from "../../src/domain/generation-speed.ts";
import { type GenerationResult, GenerationStatus } from "../../src/domain/run-result.ts";

function run(durationMs: number, status: GenerationStatus = GenerationStatus.Ok): GenerationResult {
  return {
    entryId: "entry" as CorpusEntryId,
    optionSetId: "default",
    status,
    durationMs,
    timeLimitMs: 120_000,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

describe("compareGenerationSpeed", () => {
  it.each([
    [10_000, 12_500, GenerationSpeed.NotSlower],
    [10_000, 12_501, GenerationSpeed.Slower],
    [10_000, 20_000, GenerationSpeed.Slower],
    [10_000, 20_001, GenerationSpeed.TooSlow],
    [9_999, 30_000, GenerationSpeed.NotSlower],
    [63_000, 92_000, GenerationSpeed.Slower],
  ])(
    "compareGenerationSpeed of a %i ms golden and a %i ms candidate is %s",
    (golden, candidate, expected) => {
      expect(compareGenerationSpeed(run(golden), run(candidate))).toBe(expected);
    },
  );

  it("compareGenerationSpeed with a failed golden run is not slower", () => {
    const golden = run(10_000, GenerationStatus.Failed);

    expect(compareGenerationSpeed(golden, run(30_000))).toBe(GenerationSpeed.NotSlower);
  });

  it("compareGenerationSpeed with a timed-out candidate run is not slower", () => {
    const candidate = run(30_000, GenerationStatus.TimedOut);

    expect(compareGenerationSpeed(run(10_000), candidate)).toBe(GenerationSpeed.NotSlower);
  });
});

describe("confirmGenerationSpeed", () => {
  const CLEARED = { goldenMs: 10_000, candidateMs: 20_000 };
  const CONFIRMED = { goldenMs: 10_000, candidateMs: 20_001 };

  const { BudgetSpent } = RemeasureSkipReason;

  it.each([
    [GenerationSpeed.TooSlow, CLEARED, [GenerationSpeed.Slower, CLEARED, null]],
    [GenerationSpeed.TooSlow, CONFIRMED, [GenerationSpeed.TooSlow, CONFIRMED, null]],
    [GenerationSpeed.TooSlow, undefined, [GenerationSpeed.TooSlow, null, null]],
    [GenerationSpeed.TooSlow, BudgetSpent, [GenerationSpeed.TooSlow, null, BudgetSpent]],
    [GenerationSpeed.Slower, CONFIRMED, [GenerationSpeed.Slower, null, null]],
    [GenerationSpeed.Slower, BudgetSpent, [GenerationSpeed.Slower, null, null]],
  ] as const)(
    "confirmGenerationSpeed of %s with second run %o is %o",
    (first, secondRun, [speed, remeasurement, skipReason]) => {
      expect(confirmGenerationSpeed(first, secondRun)).toEqual({
        speed,
        remeasurement,
        skipReason,
      });
    },
  );
});
