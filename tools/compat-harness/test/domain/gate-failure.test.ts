import { describe, expect, it } from "vitest";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import { isComparisonTooSlow, isGateFailure } from "../../src/domain/gate-failure.ts";
import {
  GenerationSpeed,
  NOT_SLOWER,
  type SpeedVerdict,
} from "../../src/domain/generation-speed.ts";
import { type ComparisonResult, ComparisonStatus } from "../../src/domain/run-result.ts";

const TOO_SLOW: SpeedVerdict = {
  speed: GenerationSpeed.TooSlow,
  remeasurement: { goldenMs: 10_000, candidateMs: 30_000 },
  skipReason: null,
};
const SLOWER: SpeedVerdict = {
  speed: GenerationSpeed.Slower,
  remeasurement: null,
  skipReason: null,
};

function comparison(status: ComparisonStatus, speed: SpeedVerdict): ComparisonResult {
  return {
    entryId: "entry" as CorpusEntryId,
    optionSetId: "default",
    status,
    firstDifferentLine: null,
    differentLineCount: 0,
    differentTypeNames: [],
    intentionalDifferenceIds: [],
    speed,
    typeCheckMs: 0,
  };
}

describe("isComparisonTooSlow", () => {
  it.each([
    [NOT_SLOWER, false],
    [SLOWER, false],
    [TOO_SLOW, true],
  ])("isComparisonTooSlow of speed %o is %s", (speed, expected) => {
    expect(isComparisonTooSlow(comparison(ComparisonStatus.Identical, speed))).toBe(expected);
  });
});

describe("isGateFailure", () => {
  it.each([
    [ComparisonStatus.Identical, NOT_SLOWER, false],
    [ComparisonStatus.TypeIdentical, SLOWER, false],
    [ComparisonStatus.GoldenFailed, NOT_SLOWER, false],
    [ComparisonStatus.GoldenInvalid, NOT_SLOWER, false],
    [ComparisonStatus.Different, NOT_SLOWER, true],
    [ComparisonStatus.TypesAdded, NOT_SLOWER, true],
    [ComparisonStatus.GoldenTimedOut, NOT_SLOWER, true],
    [ComparisonStatus.CandidateTimedOut, NOT_SLOWER, true],
    [ComparisonStatus.Identical, TOO_SLOW, true],
  ])("isGateFailure of %s with speed %o is %s", (status, speed, expected) => {
    expect(isGateFailure(comparison(status, speed))).toBe(expected);
  });
});
