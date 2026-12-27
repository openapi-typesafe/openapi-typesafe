import { describe, expect, it } from "vitest";
import { buildCompatibilityReport, type ReportInput } from "../../src/application/report.ts";
import { renderMarkdownReport } from "../../src/application/report-markdown.ts";
import type { CorpusEntryId } from "../../src/domain/corpus-entry.ts";
import { GenerationSpeed, RemeasureSkipReason } from "../../src/domain/generation-speed.ts";
import {
  type ComparisonResult,
  ComparisonStatus,
  type GenerationResult,
  GenerationStatus,
} from "../../src/domain/run-result.ts";

function run(
  entryId: string,
  durationMs: number,
  status: GenerationStatus = GenerationStatus.Ok,
): GenerationResult {
  return {
    entryId: entryId as CorpusEntryId,
    optionSetId: "default",
    status,
    durationMs,
    timeLimitMs: 120_000,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

const REMEASUREMENT = { goldenMs: 10_000, candidateMs: 25_000 };

/** The comparison of the slowest case: identical output, too slow once re-measured. */
const SLOWEST: ComparisonResult = {
  entryId: "slowest" as CorpusEntryId,
  optionSetId: "default",
  status: ComparisonStatus.Identical,
  firstDifferentLine: null,
  differentLineCount: 0,
  differentTypeNames: [],
  intentionalDifferenceIds: [],
  speed: { speed: GenerationSpeed.TooSlow, remeasurement: REMEASUREMENT, skipReason: null },
  typeCheckMs: 0,
};

const INPUT: ReportInput = {
  goldenLabel: "fork-base",
  candidateLabel: "current",
  generatedAt: new Date("2026-11-23T12:00:00.000Z"),
  comparisons: [SLOWEST],
  goldenResults: [
    run("even", 10_000),
    run("slower", 10_000),
    run("slowest", 10_000),
    run("short", 1_000),
    run("missing", 10_000),
  ],
  candidateResults: [
    run("even", 12_500),
    run("slower", 15_000),
    run("slowest", 30_000),
    run("short", 9_000),
  ],
  intentionalDifferences: [],
};

describe("buildCompatibilityReport speed", () => {
  it("buildCompatibilityReport lists runs slower than the warning ratio, slowest first", () => {
    const report = buildCompatibilityReport(INPUT);

    expect(report.slowerRuns).toEqual([
      {
        case: "default/slowest",
        goldenMs: 10_000,
        candidateMs: 30_000,
        remeasurement: REMEASUREMENT,
        skipReason: null,
        isTooSlow: true,
      },
      {
        case: "default/slower",
        goldenMs: 10_000,
        candidateMs: 15_000,
        remeasurement: null,
        skipReason: null,
        isTooSlow: false,
      },
    ]);
  });

  it("renderMarkdownReport renders the slower runs with their ratio and re-measurement", () => {
    const markdown = renderMarkdownReport(buildCompatibilityReport(INPUT));

    expect(markdown).toContain("## Slower than the golden");
    expect(markdown).toContain(
      "| default/slowest | 10000 | 30000 | 3.00x | 10000 / 25000 ms, 2.50x | yes |",
    );
    expect(markdown).toContain("| default/slower | 10000 | 15000 | 1.50x | not run | no |");
  });

  it("renderMarkdownReport counts and marks the too-slow cases the budget left unmeasured", () => {
    const skipped = (entryId: string, skipReason: RemeasureSkipReason): ComparisonResult => ({
      ...SLOWEST,
      entryId: entryId as CorpusEntryId,
      speed: { speed: GenerationSpeed.TooSlow, remeasurement: null, skipReason },
    });
    const report = buildCompatibilityReport({
      ...INPUT,
      comparisons: [
        skipped("slowest", RemeasureSkipReason.BudgetSpent),
        skipped("other", RemeasureSkipReason.DocumentConfirmed),
      ],
      goldenResults: [run("slowest", 10_000), run("other", 10_000)],
      candidateResults: [run("slowest", 30_000), run("other", 25_000)],
    });

    const markdown = renderMarkdownReport(report);

    expect(markdown).toContain("Too slow without a second run (budget spent): 1.");
    expect(markdown).toContain(
      "| default/slowest | 10000 | 30000 | 3.00x | not re-measured: budget spent | yes |",
    );
    expect(markdown).toContain(
      "| default/other | 10000 | 25000 | 2.50x | not re-measured: another case of the document " +
        "failed | yes |",
    );
  });

  it("renderMarkdownReport without slower runs says none", () => {
    const report = buildCompatibilityReport({ ...INPUT, candidateResults: [] });

    const markdown = renderMarkdownReport(report);

    expect(markdown).toMatch(/## Slower than the golden\n\n.*\n\nToo slow without a second/);
    expect(markdown).toContain("run (budget spent): 0.\n\nNone.");
  });
});
