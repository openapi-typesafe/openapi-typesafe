import type { Change, ManualStep } from "../domain/migration-findings.js";
import { mayNameGenerator } from "../domain/package-names.js";
import { callFlagSteps } from "./call-flag-accounting.js";
import { type IsKeptPlace, keptPlaces, withEarnedKeptAt } from "./kept-places.js";
import { type AccountedFile, accountingSteps } from "./mention-accounting.js";
import type { DocumentReaders } from "./ports.js";
import { type CoversLine, stepCoverage } from "./step-coverage.js";

/**
 * The accounting of a whole project's plan at its single exit (ADR-048, "Fail closed", stage
 * (b)): which lines the steps cover, the steps of calls that pass old flags to what the plan
 * renamed, and each file's left old names and long options.
 */

/** A planned file's report so far, as the accounting reads it. */
export interface PlannedReport {
  readonly path: string;
  readonly isChanged: boolean;
  readonly changes: readonly Change[];
  readonly manualSteps: readonly ManualStep[];
}

/** A file before the accounting: its report so far, its text to write, and how it is read. */
export interface UnaccountedFile {
  readonly report: PlannedReport;
  readonly text: string | undefined;
  readonly accounted: AccountedFile;
}

/** What the accounting of every file reads of the whole project's plan. */
export interface ProjectAccounting {
  readonly covers: CoversLine;
  readonly callSteps: ReadonlyMap<string, readonly ManualStep[]>;
  /** Whether a kept place of a caller's step still names the old generator (kept-places.ts). */
  readonly isKept: IsKeptPlace;
}

/**
 * What the accounting reads of a text: the old name, a long option, or an old flag as a word of
 * its own (`-it`, not `split-it`). A file with none of them, no escape that may spell them and
 * no change or step keeps no text until the accounting, so a large project does not hold all
 * its texts at once.
 */
const ACCOUNTED_TEXT_RE =
  /openapi-typescript|immutable|ArrayLength|array-length|(?<![\w-])-(?:it|ap)(?![\w-])|--redoc/;
/** An escape that spells a letter or a dash: `\u0074`, `\x2d`, an octal `\055`. */
const LETTER_ESCAPE_RE = /\\[ux0-7]/;

/** Whether the accounting may find something in a text, as written or spelled (above). */
const mayHoldAccounted = (text: string): boolean =>
  ACCOUNTED_TEXT_RE.test(text) || LETTER_ESCAPE_RE.test(text) || mayNameGenerator(text);

/** A file whose text the accounting cannot need is kept without it (above). */
export const withAccountedText = (file: UnaccountedFile): UnaccountedFile => {
  const { report, accounted } = file;
  const isKept =
    report.isChanged || report.manualSteps.length > 0 || mayHoldAccounted(accounted.text);
  return isKept ? file : { ...file, accounted: { ...accounted, text: "" } };
};

/** Which lines the planned files' steps cover, and the steps of calls with old flags. */
export function projectAccounting(
  files: readonly UnaccountedFile[],
  readers: DocumentReaders,
): ProjectAccounting {
  const stepped = files.map(({ report, accounted }) => ({
    path: report.path,
    text: accounted.text,
    steps: report.manualSteps,
  }));
  const covers = stepCoverage(stepped, readers);
  const scanned = files.map(({ report, accounted }) => ({
    path: report.path,
    text: accounted.text,
    changes: report.changes,
    shellKind: accounted.shellKind,
    isRead: accounted.isRead,
  }));
  const isKept = keptPlaces(files.map(({ report, accounted }) => ({ ...report, ...accounted })));
  return { covers, callSteps: callFlagSteps(scanned, covers, readers), isKept };
}

/**
 * A file's final steps: its own, those of calls that pass it old flags, and its old names and
 * long options accounted for (mention-accounting.ts).
 */
export function accountedSteps(
  file: UnaccountedFile,
  accounting: ProjectAccounting,
  readers: DocumentReaders,
): ManualStep[] {
  const { report, accounted } = file;
  const calls = accounting.callSteps.get(report.path) ?? [];
  return [
    ...[...report.manualSteps, ...calls].map((step) => withEarnedKeptAt(step, accounting.isKept)),
    ...accountingSteps(accounted, readers, accounting.covers),
  ];
}
