import { describe, expect, it } from "vitest";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import { type GenerationResult, GenerationStatus } from "../../src/domain/run-result.ts";
import { caseTimeLimitMs, isNearTimeout } from "../../src/domain/time-limits.ts";

const POLICY = { fallbackMs: 240_000, minimumMs: 120_000, referenceFactor: 3 };

describe("caseTimeLimitMs", () => {
  it("caseTimeLimitMs without a reference run returns the fallback", () => {
    expect(caseTimeLimitMs(POLICY, undefined)).toBe(240_000);
  });

  it("caseTimeLimitMs with a short reference run returns the minimum", () => {
    expect(caseTimeLimitMs(POLICY, 1_000)).toBe(120_000);
  });

  it("caseTimeLimitMs with a long reference run returns the factor times it", () => {
    expect(caseTimeLimitMs(POLICY, 63_000)).toBe(189_000);
  });

  it("caseTimeLimitMs rounds a fractional limit up to a whole millisecond", () => {
    expect(caseTimeLimitMs({ ...POLICY, minimumMs: 1, referenceFactor: 1.5 }, 3)).toBe(5);
  });

  it("caseTimeLimitMs at the minimum boundary returns the minimum", () => {
    expect(caseTimeLimitMs(POLICY, 40_000)).toBe(120_000);
  });
});

describe("isNearTimeout", () => {
  const run = (status: GenerationStatus, durationMs: number): GenerationResult => ({
    entryId: "entry" as CorpusEntryId,
    optionSetId: "default",
    status,
    durationMs,
    timeLimitMs: 300,
    attemptCount: 1,
    errorExcerpt: "",
  });

  it.each([
    [GenerationStatus.Ok, 200, false],
    [GenerationStatus.Ok, 201, true],
    [GenerationStatus.TimedOut, 300, false],
    [GenerationStatus.Failed, 250, false],
  ])("isNearTimeout of a %s run of %i ms under a 300 ms limit is %s", (status, ms, expected) => {
    expect(isNearTimeout(run(status, ms))).toBe(expected);
  });
});
