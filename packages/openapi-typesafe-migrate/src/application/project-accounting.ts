import type { ManifestDeclarations } from "../domain/declared-packages.js";
import type { Change, ManualStep } from "../domain/migration-findings.js";
import {
  GENERATOR_COMMAND,
  mayNameGenerator,
  namesOriginalPackage,
} from "../domain/package-names.js";
import { API_SETTINGS_KEY, apiSettingSteps, movesGenerator } from "./api-setting-steps.js";
import { callFlagSteps } from "./call-flag-accounting.js";
import { type IsKeptPlace, keptPlaces, withEarnedKeptAt } from "./kept-places.js";
import { type AccountedFile, accountingSteps } from "./mention-accounting.js";
import type { DocumentReaders } from "./ports.js";
import type { IsRenamed, ReachedCallees } from "./reached-callees.js";
import { type CoversLine, stepCoverage } from "./step-coverage.js";
import { configNameSteps } from "./tool-config-names.js";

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
  /** What the manifests declare, which tells the configs of tools (tool-config-names.ts). */
  readonly manifests: readonly ManifestDeclarations[];
  /** Whether the project moves its generator (api-setting-steps.ts). */
  readonly isGeneratorMoved: boolean;
}

/**
 * What the accounting reads of a text: an old name, a long option, or an old flag as a word of
 * its own (`-it`, not `split-it`), or settings of a Redocly config. A file with none of them, no
 * escape that may spell them and no change or step keeps no text until the accounting, so a large
 * project does not hold all its texts at once.
 */
const ACCOUNTED_TEXT_RE =
  /immutable|ArrayLength|array-length|(?<![\w-])-(?:it|ap)(?![\w-])|--redoc/;
/** An escape that spells a letter or a dash: `\u0074`, `\x2d`, an octal `\055`. */
const LETTER_ESCAPE_RE = /\\[ux0-7]/;

/** Whether the accounting may find something in a text, as written or spelled (above). */
const mayHoldAccounted = (text: string): boolean =>
  namesOriginalPackage(text) ||
  ACCOUNTED_TEXT_RE.test(text) ||
  text.includes(API_SETTINGS_KEY) ||
  LETTER_ESCAPE_RE.test(text) ||
  mayNameGenerator(text);

/** A file whose text the accounting cannot need is kept without it (above). */
export const withAccountedText = (file: UnaccountedFile): UnaccountedFile => {
  const { report, accounted } = file;
  const isKept =
    report.isChanged || report.manualSteps.length > 0 || mayHoldAccounted(accounted.text);
  return isKept ? file : { ...file, accounted: { ...accounted, text: "" } };
};

const SCRIPT_KEY_PREFIX = "scripts.";

/** Whether the plan renamed a generator in a file, or in one script of a manifest. */
function renamedIn(files: readonly UnaccountedFile[]): IsRenamed {
  const places = new Map(
    files.map(({ report: { path, changes } }) => [
      path,
      new Set(changes.flatMap((one) => (one.kind === "command-renamed" ? [one.location] : []))),
    ]),
  );
  return (path, script) => {
    const renamed = places.get(path);
    return script === undefined
      ? (renamed?.size ?? 0) > 0
      : renamed?.has(`${SCRIPT_KEY_PREFIX}${script}`) === true;
  };
}

/** What the project's plan gives the accounting of its files. */
export interface AccountedProject {
  readonly calleesOf: (isRenamed: IsRenamed) => ReachedCallees;
  readonly manifests: readonly ManifestDeclarations[];
}

/** Which lines the planned files' steps cover, and the steps of calls with old flags. */
export function projectAccounting(
  files: readonly UnaccountedFile[],
  readers: DocumentReaders,
  { calleesOf, manifests }: AccountedProject,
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
  }));
  const isKept = keptPlaces(files.map(({ report, accounted }) => ({ ...report, ...accounted })));
  const callSteps = callFlagSteps(scanned, covers, calleesOf(renamedIn(files)));
  const isGeneratorMoved = files.some(({ report }) => movesGenerator(report));
  return { covers, callSteps, isKept, manifests, isGeneratorMoved };
}

/**
 * A file's final steps: its own, those of calls that pass it old flags, its old names and long
 * options accounted for (mention-accounting.ts), the old names in the configs of tools, and the
 * settings of a Redocly config that start to apply.
 */
export function accountedSteps(
  file: UnaccountedFile,
  accounting: ProjectAccounting,
  readers: DocumentReaders,
): ManualStep[] {
  const { report, accounted } = file;
  const { covers, manifests } = accounting;
  const calls = accounting.callSteps.get(report.path) ?? [];
  const left = accountingSteps(accounted, readers, covers);
  const leftAt = new Set(
    left.flatMap((step) => (step.kind === "old-name-left" ? [step.location] : [])),
  );
  const hasStep = (line: number, word: string): boolean =>
    covers(report.path, line, { kind: "name", word }) ||
    (word === GENERATOR_COMMAND && leftAt.has(`${report.path}:${line}`));
  return [
    ...[...report.manualSteps, ...calls].map((step) => withEarnedKeptAt(step, accounting.isKept)),
    ...left,
    ...configNameSteps(accounted, { readers, manifests, hasStep }),
    ...(accounting.isGeneratorMoved ? apiSettingSteps(accounted, readers) : []),
  ];
}
