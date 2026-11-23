import { describe, expect, it } from "vitest";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import { type CaseRuns, planRemeasurements } from "../../src/domain/remeasure-plan.ts";
import { GenerationStatus } from "../../src/domain/run-result.ts";

function runs(entryId: string, optionSetId: string, [goldenMs, candidateMs]: [number, number]) {
  const result = (durationMs: number) => ({
    entryId: entryId as CorpusEntryId,
    optionSetId,
    status: GenerationStatus.Ok,
    durationMs,
    timeLimitMs: 240_000,
    attemptCount: 1,
    errorExcerpt: "",
  });
  return { golden: result(goldenMs), candidate: result(candidateMs) } satisfies CaseRuns;
}

describe("planRemeasurements", () => {
  it("planRemeasurements groups the too-slow cases by document, highest ratio first", () => {
    const aDefault = runs("a", "default", [10_000, 25_000]);
    const bDefault = runs("b", "default", [10_000, 30_000]);
    const aEnum = runs("a", "enum", [10_000, 30_000]);

    const plan = planRemeasurements([aDefault, bDefault, aEnum]);

    expect(plan).toEqual([
      { entryId: "a", cases: [aEnum, aDefault] },
      { entryId: "b", cases: [bDefault] },
    ]);
  });

  it("planRemeasurements leaves out the cases that are not too slow", () => {
    const tooSlow = runs("a", "enum", [10_000, 20_001]);
    const twice = runs("a", "default", [10_000, 20_000]);
    const short = runs("b", "default", [9_999, 30_000]);

    expect(planRemeasurements([twice, tooSlow, short])).toEqual([
      { entryId: "a", cases: [tooSlow] },
    ]);
  });

  it("planRemeasurements with equal ratios keeps the input order", () => {
    const first = runs("a", "default", [10_000, 30_000]);
    const second = runs("a", "enum", [20_000, 60_000]);

    expect(planRemeasurements([first, second])[0]?.cases).toEqual([first, second]);
  });
});
