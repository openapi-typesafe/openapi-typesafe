import type { Change, FileMigration, ManualStep } from "../domain/migration-findings.js";
import type { MigrationContext } from "./config-steps.js";
import { fileMigrationFor, shellTextKindOf } from "./file-migrations.js";
import type { AccountedFile } from "./mention-accounting.js";
import { isNonRunFile } from "./non-run-files.js";
import { withOuterDeclarations } from "./outer-declarations.js";
import { withPinnedVersions } from "./pinned-versions.js";
import type {
  CallbackRewriter,
  DocumentReaders,
  FileProblem,
  Logger,
  ProjectFiles,
  SourceStringScanner,
} from "./ports.js";
import {
  accountedSteps,
  type ProjectAccounting,
  projectAccounting,
  type UnaccountedFile,
  withAccountedText,
} from "./project-accounting.js";
import { type ProjectTarget, planProjectTarget } from "./project-target.js";
import { type ChangedFile, type WriteOutcome, writeFiles } from "./project-writes.js";
import { noCallees } from "./reached-callees.js";
import { bugText } from "./tool-bugs.js";
import { UnlistedReads } from "./unlisted-reads.js";

export interface MigrateProjectDependencies {
  readonly files: ProjectFiles;
  readonly rewriter: CallbackRewriter;
  readonly scanner: SourceStringScanner;
  readonly readers: DocumentReaders;
  readonly logger: Logger;
}

export interface MigrateProjectInput {
  /** The openapi-typesafe version that renamed dependencies get. */
  readonly version: string;
  /** Write the changed files; without it the migration only reports (dry run). */
  readonly isWrite: boolean;
  /** Called once before the first file is written, and not when none is. */
  readonly beforeWrite?: () => Promise<void>;
}

export type { WriteOutcome } from "./project-writes.js";

/** Why a file was left as it was: it was not read, or a bug of the tool stopped its migration. */
export type SkipReason =
  | FileProblem
  | { readonly kind: "migration-bug"; readonly message: string }
  /** A file the project does not list that a reader needed, larger than the tool reads. */
  | { readonly kind: "unlisted-too-large"; readonly limitBytes: number };

/** A listed file that the migration left as it was, and why. */
export interface SkippedPath {
  readonly path: string;
  readonly reason: SkipReason;
}

/**
 * What the migration found: the files with changes or manual steps, the paths that were not
 * read, and what was written.
 */
export interface ProjectMigration {
  readonly files: readonly FileReport[];
  readonly skipped: readonly SkippedPath[];
  readonly write: WriteOutcome;
}

/** What the migration found in one file. */
export interface FileReport {
  readonly path: string;
  readonly isChanged: boolean;
  readonly changes: readonly Change[];
  readonly manualSteps: readonly ManualStep[];
}

/** A file's report and the text to write; the text is undefined when nothing changed. */
interface PlannedFile {
  readonly report: FileReport;
  readonly text: string | undefined;
}

type FilePlan =
  | { readonly kind: "planned"; readonly file: UnaccountedFile }
  | { readonly kind: "skipped"; readonly reason: SkipReason }
  | { readonly kind: "not-migrated" };

type MigrationAttempt =
  | { readonly kind: "migrated"; readonly migration: FileMigration }
  | { readonly kind: "skipped"; readonly reason: SkipReason };

/**
 * The migration of one file, or the bug that stopped it. Any error is a bug of the tool
 * (tool-bugs.ts): the file is skipped and named, and the other files are still reported.
 */
function attemptMigration(migrate: () => FileMigration): MigrationAttempt {
  try {
    return { kind: "migrated", migration: migrate() };
  } catch (error) {
    return { kind: "skipped", reason: { kind: "migration-bug", message: bugText(error) } };
  }
}

/** A file's final text and how the plan read it, before its accounting. */
type ReadFile = Pick<AccountedFile, "path" | "text" | "shellKind">;

/** A file as the accounting sees it: how it was read, and what the project makes of it. */
const accountedOf = (file: ReadFile, target: ProjectTarget): AccountedFile => ({
  ...file,
  // Whether a shell runs the file or a part of it (shell-run-files.ts). A run of a file the tool
  // cannot name may be any script, but no lockfile or document: a kind that never runs its text
  // (non-run-files.ts) runs only where a shell names it.
  isRun:
    (target.shellRunFiles.isAnyFileRun && !isNonRunFile(file.path, file.text)) ||
    target.shellRunFiles.partRuns.has(file.path),
  isApiPart: target.apiDescriptionParts.has(file.path),
  isCiKind: target.yamlReach.kinds.has(file.path),
});

/**
 * A file no kind of the migration reads: its steps are those its callers give it, and the
 * accounting of its old names (mention-accounting.ts). One the tool cannot read as text is left
 * out, as it was before.
 */
async function unreadFilePlan(
  path: string,
  dependencies: MigrateProjectDependencies,
  target: ProjectTarget,
): Promise<FilePlan> {
  const read = await dependencies.files.read(path);
  if (read.kind === "skipped") {
    return { kind: "not-migrated" };
  }
  const manualSteps = target.runCallerSteps.get(path) ?? [];
  const report = { path, isChanged: false, changes: [], manualSteps };
  const accounted = accountedOf({ path, text: read.text, shellKind: undefined }, target);
  return { kind: "planned", file: { report, text: undefined, accounted } };
}

/**
 * The files that other files of the project make of a kind whatever their name, made once for
 * all files (round 23): a set made for each file cost the files times the files a shell runs.
 */
const namedKindsOf = (target: ProjectTarget) => ({
  importMaps: target.importMaps,
  includedMakefiles: target.calledMakefiles.includedFiles,
  // A file a shell runs whole is a shell script whatever its name (shell-run-files.ts).
  sourcedScripts: new Set([
    ...target.sourcedScripts.sourcedFiles,
    ...target.shellRunFiles.wholeRuns,
  ]),
  dotenvFiles: target.yamlReach.envFilePaths,
  dockerfiles: target.yamlReach.dockerfilePaths,
});

type NamedKinds = ReturnType<typeof namedKindsOf>;

async function planFile(
  path: string,
  dependencies: MigrateProjectDependencies,
  target: ProjectTarget,
  named: NamedKinds,
): Promise<FilePlan> {
  const migrate = fileMigrationFor(path, named);
  if (migrate === undefined) {
    return unreadFilePlan(path, dependencies, target);
  }
  const runs = target.runCallerSteps.get(path) ?? [];
  const read = await dependencies.files.read(path);
  if (read.kind === "skipped") {
    return read;
  }
  const { rewriter, scanner, readers } = dependencies;
  const { version, catalogs, manifests, aliases, apiDescriptionParts } = target;
  const { yamlReach, makefiles, linkedFiles, sourcedScripts, keptBodies, heldValues } = target;
  const context: MigrationContext = {
    ...{ version, catalogs, manifests, aliases, apiDescriptionParts, yamlReach, makefiles },
    ...{ linkedFiles, sourcedScripts, keptBodies, heldValues },
    ...{ rewriter, scanner, readers },
  };
  const attempt = attemptMigration(() => migrate(read.text, path, context));
  if (attempt.kind === "skipped") {
    return attempt;
  }
  const { migration } = attempt;
  const isChanged = migration.text !== read.text;
  const { changes } = migration;
  const manualSteps = [...migration.manualSteps, ...runs];
  const report = { path, isChanged, changes, manualSteps };
  const shellKind = shellTextKindOf(path, named);
  const accounted = accountedOf({ path, text: migration.text, shellKind }, target);
  return {
    kind: "planned",
    file: { report, text: isChanged ? migration.text : undefined, accounted },
  };
}

/**
 * The single exit of a file's plan: its steps accounted for (project-accounting.ts), and the
 * result logged.
 */
function accountedFile(
  file: UnaccountedFile,
  accounting: ProjectAccounting,
  dependencies: MigrateProjectDependencies,
): PlannedFile | SkippedPath {
  const { report, text } = file;
  const { path, isChanged, changes } = report;
  let manualSteps: ManualStep[];
  try {
    manualSteps = accountedSteps(file, accounting, dependencies.readers);
  } catch (error) {
    // A bug of the tool (tool-bugs.ts), as in the migration of the file (attemptMigration).
    return { path, reason: { kind: "migration-bug", message: bugText(error) } };
  }
  if (isChanged || manualSteps.length > 0) {
    dependencies.logger.info("file_migrated", { path, isChanged, changes, manualSteps });
  }
  return { report: { ...report, manualSteps }, text };
}

interface ProjectPlan {
  readonly files: readonly PlannedFile[];
  readonly skipped: readonly SkippedPath[];
}

/** A skipped file, reported and logged. */
function skip(skipped: SkippedPath[], found: SkippedPath, logger: Logger): void {
  skipped.push(found);
  logger.warn("file_skipped", { path: found.path, reason: found.reason });
}

/** The planned files with their steps accounted for; a file the accounting fails is skipped. */
function accountedFiles(
  planned: readonly UnaccountedFile[],
  dependencies: MigrateProjectDependencies,
  target: ProjectTarget,
  skipped: SkippedPath[],
): PlannedFile[] {
  const { calleesOf = () => noCallees() } = target.sourcedScripts;
  const { manifests } = target;
  const accounting = projectAccounting(planned, dependencies.readers, { calleesOf, manifests });
  const files: PlannedFile[] = [];
  for (const file of planned) {
    const found = accountedFile(file, accounting, dependencies);
    if ("reason" in found) {
      skip(skipped, found, dependencies.logger);
    } else if (found.report.isChanged || found.report.manualSteps.length > 0) {
      files.push(found);
    }
  }
  return files;
}

/**
 * Every file is read and migrated before anything is written, so a file that cannot be read
 * leaves the project as it was instead of half migrated. Such a file is skipped and reported.
 */
async function planProject(
  paths: readonly string[],
  dependencies: MigrateProjectDependencies,
  version: string,
): Promise<ProjectPlan> {
  const planned: UnaccountedFile[] = [];
  const skipped: SkippedPath[] = [];
  const target = await planProjectTarget(paths, dependencies, version);
  const named = namedKindsOf(target);
  for (const path of paths) {
    const plan = await planFile(path, dependencies, target, named);
    if (plan.kind === "skipped") {
      skip(skipped, { path, reason: plan.reason }, dependencies.logger);
    } else if (plan.kind === "planned") {
      planned.push(withAccountedText(plan.file));
    }
  }
  const stepped = await withOuterDeclarations(planned, target.manifests, dependencies);
  const versioned = withPinnedVersions(stepped, version);
  const files = accountedFiles(versioned, dependencies, target, skipped);
  return { files, skipped: [...skipped].sort((left, right) => compare(left.path, right.path)) };
}

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** The changed files' paths and texts, in path order. */
const changedFiles = (planned: readonly PlannedFile[]): ChangedFile[] =>
  planned.flatMap(({ report, text }) => (text === undefined ? [] : [{ path: report.path, text }]));

/**
 * Migrate every file of a project (ENGINEERING_PLAN 10.1): package.json files, catalogs, module
 * specifiers and `transform` callbacks in sources, and the generator command in scripts. Reads
 * and migrates every file first, then writes the changed ones, only with `isWrite`. Gives the
 * files with changes or manual steps in path order, the skipped paths, and what was written.
 */
export async function migrateProject(
  dependencies: MigrateProjectDependencies,
  input: MigrateProjectInput,
): Promise<ProjectMigration> {
  const listing = await dependencies.files.listFiles();
  const paths = [...listing.files].sort();
  const { version, isWrite, beforeWrite } = input;
  dependencies.logger.info("migration_started", { fileCount: paths.length, version, isWrite });
  const files = new UnlistedReads(dependencies.files);
  const plan = await planProject(paths, { ...dependencies, files }, version);
  const unread = files.tooLargeFiles().map(({ path, limitBytes }) => {
    const reason: SkipReason = { kind: "unlisted-too-large", limitBytes };
    dependencies.logger.warn("unlisted_file_too_large", { path, limitBytes });
    return { path, reason };
  });
  const skipped = [...listing.skipped, ...plan.skipped, ...unread];
  const hasBug = plan.skipped.some(({ reason }) => reason.kind === "migration-bug");
  const changed = changedFiles(plan.files);
  const { logger } = dependencies;
  const write: WriteOutcome = isWrite
    ? await writeFiles({ changed, hasBug, files: dependencies.files, beforeWrite, logger })
    : { kind: "dry-run" };
  dependencies.logger.info("migration_finished", {
    changedFiles: plan.files.length,
    skippedFiles: skipped.length,
    write: write.kind,
  });
  return { files: plan.files.map((file) => file.report), skipped, write };
}
