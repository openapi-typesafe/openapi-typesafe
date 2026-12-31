import { assertNever } from "../domain/assert-never.js";
import { terminalSafeText } from "../domain/terminal-text.js";
import { hideUrlCredentials } from "../domain/url-credentials.js";
import {
  changeMessage,
  dryRunNote,
  HELD_NOTE,
  NEXT_STEPS,
  NONE_WRITTEN,
  NOT_WRITTEN_HEADING,
  NOTHING_ELSE_FOUND,
  NOTHING_FOUND,
  SKIPPED_HEADING,
  skippedMessage,
  WRITTEN_HEADING,
  writeFailedMessage,
  writtenNote,
} from "./messages.js";
import type { FileReport, ProjectMigration, WriteOutcome } from "./migrate-project.js";
import { manualStepMessages } from "./repeated-steps.js";
import type { SkippedPath } from "./skipped-paths.js";

function changesSection(reports: readonly FileReport[]): string[] {
  const changed = reports.filter((report) => report.changes.length > 0);
  if (changed.length === 0) {
    return [];
  }
  return [
    "Changes:",
    ...changed.flatMap((report) => [
      `  ${report.path}`,
      ...report.changes.map((change) => `    ${changeMessage(change)}`),
    ]),
    "",
  ];
}

function manualStepsSection(reports: readonly FileReport[]): string[] {
  const files = new Set(reports.map(({ path }) => path));
  const steps = reports.flatMap((report) =>
    manualStepMessages(report.manualSteps, files).map((message) => `  ${report.path}: ${message}`),
  );
  return steps.length === 0 ? [] : ["Manual steps:", ...steps, ""];
}

function skippedSection(skipped: readonly SkippedPath[]): string[] {
  if (skipped.length === 0) {
    return [];
  }
  const lines = skipped.map((file) => `  ${file.path}: ${skippedMessage(file.reason)}`);
  return [SKIPPED_HEADING, ...lines, ""];
}

const listed = (paths: readonly string[]): string[] => paths.map((path) => `  ${path}`);

/** The end of the report: what was written, or where the writing stopped. */
function writeSection(write: WriteOutcome, reports: readonly FileReport[]): string[] {
  switch (write.kind) {
    case "dry-run":
      return [dryRunNote(reports.filter(({ isChanged }) => isChanged).length)];
    case "written":
      return [writtenNote(write.paths.length)];
    case "held":
      return [HELD_NOTE];
    case "failed":
      return [
        writeFailedMessage(write.failed.path, write.failed.reason),
        ...(write.written.length === 0 ? [NONE_WRITTEN] : [WRITTEN_HEADING]),
        ...listed(write.written),
        ...(write.notWritten.length === 0 ? [] : [NOT_WRITTEN_HEADING]),
        ...listed(write.notWritten),
      ];
    default:
      return assertNever(write);
  }
}

/**
 * The report's lines as printed. A line quotes file names and text of the project, so each one is
 * shown as one plain line: a line break or an escape sequence in a file name must not forge a CI
 * command or erase the lines before it (terminal-text.ts), and the credentials of a URL must not
 * reach a CI log (url-credentials.ts).
 */
function printed(lines: readonly string[]): string {
  return `${lines.map((line) => terminalSafeText(hideUrlCredentials(line))).join("\n")}\n`;
}

/**
 * The summary the command prints: changes per file, manual steps, skipped paths, what to do
 * next, and what was written.
 */
export function renderReport(migration: ProjectMigration): string {
  const reports = migration.files;
  const skipped = skippedSection(migration.skipped);
  if (reports.length === 0) {
    // A file that a bug of the tool skipped was read and had something to migrate.
    const hasBug = migration.skipped.some((file) => file.reason.kind === "migration-bug");
    return printed([...skipped, hasBug ? NOTHING_ELSE_FOUND : NOTHING_FOUND]);
  }
  const lines = [
    ...changesSection(reports),
    ...manualStepsSection(reports),
    ...skipped,
    "Next steps:",
    ...NEXT_STEPS.map((step, index) => `  ${index + 1}. ${step}`),
    "",
    ...writeSection(migration.write, reports),
  ];
  return printed(lines);
}
