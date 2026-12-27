import { describe, expect, it } from "vitest";
import { referenceDurations } from "../../src/application/reference-durations.ts";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import { type GenerationResult, GenerationStatus } from "../../src/domain/run-result.ts";

function run(
  entryId: string,
  optionSetId: string,
  durationMs: number,
  status: GenerationStatus = GenerationStatus.Ok,
): GenerationResult {
  return {
    entryId: entryId as CorpusEntryId,
    optionSetId,
    status,
    durationMs,
    timeLimitMs: 240_000,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

const OPT_IN = { id: "fix", flags: ["--fix"], baselineOptionSetId: "default" };

describe("referenceDurations", () => {
  it("referenceDurations maps each successful run to its duration", () => {
    const durations = referenceDurations([run("a", "default", 5), run("b", "enum", 7)], []);

    expect([...durations]).toEqual([
      ["default/a", 5],
      ["enum/b", 7],
    ]);
  });

  it("referenceDurations gives an opt-in option set the run of its baseline", () => {
    const durations = referenceDurations([run("a", "default", 5), run("b", "enum", 7)], [OPT_IN]);

    expect(durations.get("fix/a")).toBe(5);
    expect(durations.has("fix/b")).toBe(false);
  });

  it("referenceDurations leaves out failed and timed-out runs", () => {
    const durations = referenceDurations(
      [
        run("a", "default", 5, GenerationStatus.Failed),
        run("b", "default", 9, GenerationStatus.TimedOut),
      ],
      [OPT_IN],
    );

    expect(durations.size).toBe(0);
  });
});
