import { describe, expect, it } from "vitest";
import { encodeJson } from "../../src/application/codecs.ts";
import {
  generationResultsPath,
  outputPath,
  speedRemeasurementsPath,
} from "../../src/application/layout.ts";
import { compareOutputs } from "../../src/application/use-cases/compare-outputs.ts";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import {
  GenerationSpeed,
  NOT_SLOWER,
  RemeasureSkipReason,
} from "../../src/domain/generation-speed.ts";
import {
  ComparisonStatus,
  type GenerationResult,
  GenerationStatus,
} from "../../src/domain/run-result.ts";
import { InMemoryFileStore } from "../fakes/in-memory-file-store.ts";
import { RecordingLogger } from "../fakes/recording-logger.ts";
import { steppingClock } from "../fakes/stepping-clock.ts";

const OPTIONS = { goldenLabel: "golden", candidateLabel: "candidate", concurrency: 1 };

/** One run of a case: its status, how long it took and the output text when it succeeded. */
interface Run {
  readonly status?: GenerationStatus;
  readonly durationMs?: number;
  readonly text?: string;
}

function result(label: string, entryId: string, run: Run): GenerationResult {
  return {
    entryId: entryId as CorpusEntryId,
    optionSetId: "default",
    status: run.status ?? GenerationStatus.Ok,
    durationMs: run.durationMs ?? 1,
    timeLimitMs: 120_000,
    attemptCount: 2,
    errorExcerpt: label,
  };
}

/** Stores the results and outputs of both labels for cases of one golden and one candidate run. */
function setUp(cases: Record<string, { golden: Run; candidate: Run }>): InMemoryFileStore {
  const cache = new InMemoryFileStore();
  for (const label of ["golden", "candidate"] as const) {
    const results = Object.entries(cases).map(([entryId, runs]) => {
      const text = runs[label].text ?? "a";
      cache.files.set(outputPath(label, "default", entryId as CorpusEntryId), text);
      return result(label, entryId, runs[label]);
    });
    cache.files.set(generationResultsPath(label), encodeJson(results));
  }
  return cache;
}

describe("compareOutputs runs", () => {
  it("compareOutputs with a timed-out golden run reports golden-timed-out", async () => {
    const cache = setUp({
      slow: { golden: { status: GenerationStatus.TimedOut }, candidate: {} },
      broken: { golden: { status: GenerationStatus.Failed }, candidate: {} },
    });

    const results = await compareOutputs(
      { cache, monotonicClock: steppingClock(0), logger: new RecordingLogger() },
      OPTIONS,
    );

    expect(results.map((r) => r.status)).toEqual([
      ComparisonStatus.GoldenTimedOut,
      ComparisonStatus.GoldenFailed,
    ]);
  });

  it("compareOutputs with a match over twice as slow keeps the status, too slow", async () => {
    const cache = setUp({
      tooSlow: { golden: { durationMs: 10_000 }, candidate: { durationMs: 20_001 } },
      slower: { golden: { durationMs: 10_000 }, candidate: { durationMs: 20_000 } },
    });

    const results = await compareOutputs(
      { cache, monotonicClock: steppingClock(0), logger: new RecordingLogger() },
      OPTIONS,
    );

    expect(results.map((r) => [r.status, r.speed])).toEqual([
      [ComparisonStatus.Identical, { ...NOT_SLOWER, speed: GenerationSpeed.TooSlow }],
      [ComparisonStatus.Identical, { ...NOT_SLOWER, speed: GenerationSpeed.Slower }],
    ]);
  });

  it("compareOutputs keeps a different case different when the candidate is too slow", async () => {
    const cache = setUp({
      changed: {
        golden: { durationMs: 10_000, text: "a" },
        candidate: { durationMs: 30_000, text: "b" },
      },
    });

    const results = await compareOutputs(
      { cache, monotonicClock: steppingClock(0), logger: new RecordingLogger() },
      OPTIONS,
    );

    expect(results.map((r) => [r.status, r.speed.speed])).toEqual([
      [ComparisonStatus.Different, GenerationSpeed.TooSlow],
    ]);
  });

  it("compareOutputs takes a too-slow case's speed from its re-measurement or skip", async () => {
    const cache = setUp({
      cleared: { golden: { durationMs: 10_000 }, candidate: { durationMs: 30_000 } },
      confirmed: { golden: { durationMs: 10_000 }, candidate: { durationMs: 30_000 } },
      skipped: { golden: { durationMs: 10_000 }, candidate: { durationMs: 30_000 } },
    });
    const skipReason = RemeasureSkipReason.BudgetSpent;
    const cleared = { entryId: "cleared", optionSetId: "default", goldenMs: 10_000 };
    const confirmed = { entryId: "confirmed", optionSetId: "default", goldenMs: 10_000 };
    cache.files.set(
      speedRemeasurementsPath("golden", "candidate"),
      encodeJson([
        { ...cleared, candidateMs: 11_000 },
        { ...confirmed, candidateMs: 20_001 },
        { entryId: "skipped", optionSetId: "default", skipReason },
      ]),
    );

    const results = await compareOutputs(
      { cache, monotonicClock: steppingClock(0), logger: new RecordingLogger() },
      OPTIONS,
    );

    expect(results.map((r) => r.speed)).toEqual([
      {
        speed: GenerationSpeed.NotSlower,
        remeasurement: { goldenMs: 10_000, candidateMs: 11_000 },
        skipReason: null,
      },
      {
        speed: GenerationSpeed.TooSlow,
        remeasurement: { goldenMs: 10_000, candidateMs: 20_001 },
        skipReason: null,
      },
      { speed: GenerationSpeed.TooSlow, remeasurement: null, skipReason },
    ]);
  });

  it("compareOutputs logs a warning for a candidate slower than the warning ratio", async () => {
    const cache = setUp({
      slower: { golden: { durationMs: 10_000 }, candidate: { durationMs: 12_501 } },
      even: { golden: { durationMs: 10_000 }, candidate: { durationMs: 12_500 } },
    });
    const logger = new RecordingLogger();

    await compareOutputs({ cache, monotonicClock: steppingClock(0), logger }, OPTIONS);

    const warnings = logger.records.filter((r) => r.event === "generation_slower_than_golden");
    expect(warnings).toEqual([
      {
        level: "warn",
        event: "generation_slower_than_golden",
        fields: {
          entryId: "slower",
          optionSetId: "default",
          goldenMs: 10_000,
          candidateMs: 12_501,
          speed: GenerationSpeed.Slower,
          remeasuredGoldenMs: null,
          remeasuredCandidateMs: null,
        },
      },
    ]);
  });

  it("compareOutputs logs a too-slow case at warning level", async () => {
    const cache = setUp({
      tooSlow: { golden: { durationMs: 10_000 }, candidate: { durationMs: 30_000 } },
      fast: { golden: { durationMs: 10_000 }, candidate: { durationMs: 10_000 } },
    });
    const logger = new RecordingLogger();

    await compareOutputs({ cache, monotonicClock: steppingClock(0), logger }, OPTIONS);

    const finished = logger.records.filter((r) => r.event === "comparison_finished");
    expect(finished.map((r) => [r.level, r.fields.speed])).toEqual([
      ["warn", GenerationSpeed.TooSlow],
      ["info", GenerationSpeed.NotSlower],
    ]);
  });
});
