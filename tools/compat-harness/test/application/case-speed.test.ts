import { describe, expect, it } from "vitest";
import { caseSpeed, logSlowerRun } from "../../src/application/case-speed.ts";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import { GenerationSpeed, NOT_SLOWER } from "../../src/domain/generation-speed.ts";
import { type GenerationResult, GenerationStatus } from "../../src/domain/run-result.ts";
import { RecordingLogger } from "../fakes/recording-logger.ts";

function run(durationMs: number): GenerationResult {
  return {
    entryId: "entry" as CorpusEntryId,
    optionSetId: "default",
    status: GenerationStatus.Ok,
    durationMs,
    timeLimitMs: 120_000,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

describe("caseSpeed", () => {
  it("caseSpeed without a candidate run is not slower", () => {
    expect(caseSpeed(run(10_000), undefined, new Map())).toEqual(NOT_SLOWER);
  });
});

describe("logSlowerRun", () => {
  it("logSlowerRun logs both measurements of a re-measured case", () => {
    const logger = new RecordingLogger();
    const remeasurement = { goldenMs: 11_000, candidateMs: 23_000 };

    logSlowerRun(logger, run(10_000), run(30_000), {
      speed: GenerationSpeed.TooSlow,
      remeasurement,
      skipReason: null,
    });

    expect(logger.records).toEqual([
      {
        level: "warn",
        event: "generation_slower_than_golden",
        fields: {
          entryId: "entry",
          optionSetId: "default",
          goldenMs: 10_000,
          candidateMs: 30_000,
          speed: GenerationSpeed.TooSlow,
          remeasuredGoldenMs: 11_000,
          remeasuredCandidateMs: 23_000,
        },
      },
    ]);
  });

  it("logSlowerRun without a candidate run logs nothing", () => {
    const logger = new RecordingLogger();

    logSlowerRun(logger, run(10_000), undefined, NOT_SLOWER);

    expect(logger.records).toEqual([]);
  });
});
