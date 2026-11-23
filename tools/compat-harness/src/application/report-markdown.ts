import {
  type DependentResult,
  GeneratedFileStatus,
  StepStatus,
} from "../domain/dependent-result.ts";
import {
  RemeasureSkipReason,
  SLOWER_WARNING_RATIO,
  SPEED_RULE_MIN_GOLDEN_MS,
  TOO_SLOW_RATIO,
} from "../domain/generation-speed.ts";
import { ComparisonStatus, type ComparisonSummary } from "../domain/run-result.ts";
import type { CompatibilityReport, DependentsReport, SlowerRun } from "./report.ts";

const PERCENT_DIGITS = 2;
const MS_PER_SECOND = 1000;
/** Enough of a commit SHA to find it on GitHub. */
const SHORT_COMMIT_LENGTH = 12;
const STATUS_COLUMNS = Object.values(ComparisonStatus);

function formatRate(rate: number): string {
  return `${(rate * 100).toFixed(PERCENT_DIGITS)}%`;
}

/** Escape text for a markdown table cell: pipes split cells and newlines end rows. */
function escapeCell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function tableRow(cells: readonly (string | number)[]): string {
  return `| ${cells.map((cell) => escapeCell(String(cell))).join(" | ")} |`;
}

function summaryTable(rows: readonly (readonly [string, ComparisonSummary])[]): string[] {
  const header = [
    "Option set",
    "Cases",
    ...STATUS_COLUMNS,
    "Byte identity",
    "Type identity",
    "Kept types",
  ];
  return [
    tableRow(header),
    tableRow(header.map(() => "---")),
    ...rows.map(([name, summary]) =>
      tableRow([
        name,
        summary.total,
        ...STATUS_COLUMNS.map((status) => summary.byStatus[status]),
        formatRate(summary.byteIdentityRate),
        formatRate(summary.typeIdentityRate),
        formatRate(summary.keptTypeRate),
      ]),
    ),
  ];
}

function failureTable(report: CompatibilityReport): string[] {
  if (report.failureGroups.length === 0) {
    return ["No differences and no failures."];
  }
  const header = ["Status", "Reason", "Cases", "Examples"];
  return [
    tableRow(header),
    tableRow(header.map(() => "---")),
    ...report.failureGroups.map((group) =>
      tableRow([group.status, group.reason, group.caseCount, group.examples.join(", ")]),
    ),
  ];
}

function intentionalDifferenceTable(report: CompatibilityReport): string[] {
  if (report.intentionalDifferences.length === 0) {
    return ["None."];
  }
  const header = ["Id", "Change", "Issues", "Cases", "Examples"];
  return [
    tableRow(header),
    tableRow(header.map(() => "---")),
    ...report.intentionalDifferences.map((difference) =>
      tableRow([
        difference.id,
        difference.description,
        difference.issues.join(", "),
        difference.caseCount,
        difference.examples.join(", "),
      ]),
    ),
  ];
}

function dependentRow(result: DependentResult): string {
  const passedSteps = result.candidate.filter((step) => step.status === StepStatus.Passed).length;
  const identicalFiles = result.generatedFiles.filter(
    (file) => file.status === GeneratedFileStatus.Identical,
  ).length;
  return tableRow([
    `[${result.projectId}](${result.repository})`,
    `\`${result.commit.slice(0, SHORT_COMMIT_LENGTH)}\``,
    result.status,
    result.failedStep ?? "",
    `${passedSteps}/${result.candidate.length}`,
    `${identicalFiles}/${result.generatedFiles.length}`,
  ]);
}

function dependentsSection(dependents: DependentsReport | null): string[] {
  if (dependents === null) {
    return ["Not run. Run `pnpm harness dependents` before the report to include them."];
  }
  const { summary } = dependents;
  const header = ["Project", "Commit", "Status", "Failed step", "Steps passed", "Same output"];
  return [
    `${summary.total} projects: ${summary.passed} passed, ${summary.expectedFailures} failed ` +
      `as documented, ${summary.regressed} regressed, ${summary.staleExpectations} no longer ` +
      `failed as expected, ${summary.baselineFailed} failed before the switch. Generated files ` +
      `with the same output: ${summary.identicalGeneratedFiles}/${summary.generatedFiles}.`,
    "",
    tableRow(header),
    tableRow(header.map(() => "---")),
    ...dependents.results.map(dependentRow),
    ...expectedFailureList(dependents.results),
  ];
}

/** The documented breaking change behind each expected failure, as a list under the table. */
function expectedFailureList(results: readonly DependentResult[]): string[] {
  const expected = results.flatMap(({ projectId, expectedFailure }) =>
    expectedFailure === null
      ? []
      : [`- ${projectId} (${expectedFailure.step}): ${expectedFailure.reason}`],
  );
  return expected.length === 0 ? [] : ["", "Expected failures:", "", ...expected];
}

const RATIO_DIGITS = 2;

const ratioText = (goldenMs: number, candidateMs: number): string =>
  `${(candidateMs / goldenMs).toFixed(RATIO_DIGITS)}x`;

const SKIP_TEXTS: Readonly<Record<RemeasureSkipReason, string>> = {
  [RemeasureSkipReason.BudgetSpent]: "not re-measured: budget spent",
  [RemeasureSkipReason.DocumentConfirmed]: "not re-measured: another case of the document failed",
};

/**
 * Both durations of the second run and their ratio. Only too-slow cases are run again; one left
 * out says why.
 */
function remeasurementText({ remeasurement, skipReason }: SlowerRun): string {
  if (remeasurement !== null) {
    const { goldenMs, candidateMs } = remeasurement;
    return `${goldenMs} / ${candidateMs} ms, ${ratioText(goldenMs, candidateMs)}`;
  }
  return skipReason === null ? "not run" : SKIP_TEXTS[skipReason];
}

/** How many too-slow cases fail on their first measurement because the budget was spent. */
function budgetSkipLine(report: CompatibilityReport): string {
  const count = report.slowerRuns.filter(
    (run) => run.skipReason === RemeasureSkipReason.BudgetSpent,
  ).length;
  return `Too slow and ${SKIP_TEXTS[RemeasureSkipReason.BudgetSpent]}: ${count}.`;
}

function slowerRunTable(report: CompatibilityReport): string[] {
  if (report.slowerRuns.length === 0) {
    return ["None."];
  }
  const header = ["Case", "Golden (ms)", "Candidate (ms)", "Ratio", "Re-measured", "Fails gate"];
  return [
    tableRow(header),
    tableRow(header.map(() => "---")),
    ...report.slowerRuns.map((run) =>
      tableRow([
        run.case,
        run.goldenMs,
        run.candidateMs,
        ratioText(run.goldenMs, run.candidateMs),
        remeasurementText(run),
        run.isTooSlow ? "yes" : "no",
      ]),
    ),
  ];
}

/** A level-two section: a blank line, the heading, a blank line and the body. */
function section(title: string, body: readonly string[]): string[] {
  return ["", `## ${title}`, "", ...body];
}

/**
 * Render `compatibility-report.md`. Rates exclude cases where the golden generator failed, because
 * the candidate cannot be expected to match an output that does not exist.
 */
export function renderMarkdownReport(report: CompatibilityReport): string {
  const lines = [
    `# Compatibility report: ${report.candidateLabel} vs ${report.goldenLabel}`,
    "",
    `Generated at ${report.generatedAt}.`,
    `Golden: \`${report.goldenLabel}\`. Candidate: \`${report.candidateLabel}\`.`,
    ...section("Summary", summaryTable([["all", report.summary]])),
    ...section("By option set", summaryTable(Object.entries(report.byOptionSet))),
    ...section("Intentional differences", [
      "Bug fixes that change output on purpose (ENGINEERING_PLAN 7.4). The comparison rewrites " +
        "the golden text with each change first, so a case that differs only by these counts as " +
        "identical.",
      "",
      ...intentionalDifferenceTable(report),
    ]),
    ...section("Differences and failures by category", failureTable(report)),
    ...section("Slower than the golden", [
      `Warnings: candidate runs more than ${SLOWER_WARNING_RATIO}x the golden run of the same ` +
        "case, where the golden run takes at least " +
        `${SPEED_RULE_MIN_GOLDEN_MS / MS_PER_SECOND} s. ` +
        `A case above ${TOO_SLOW_RATIO}x is run again, golden and candidate one after the other ` +
        "with nothing else running, and fails the gate only if it is still that slow.",
      "",
      budgetSkipLine(report),
      "",
      ...slowerRunTable(report),
    ]),
    ...section("Real projects", [
      "Open-source dependents run as they are and switched to openapi-typesafe by package name " +
        "only (ENGINEERING_PLAN 8.4). Same output compares the files they generate.",
      "",
      ...dependentsSection(report.dependents),
    ]),
  ];
  return `${lines.join("\n")}\n`;
}
