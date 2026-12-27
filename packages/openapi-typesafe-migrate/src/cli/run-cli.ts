import { migrateProject } from "../application/migrate-project.js";
import type {
  CallbackRewriter,
  DocumentReaders,
  Logger,
  ProjectFiles,
  ProjectRootState,
  SourceStringScanner,
} from "../application/ports.js";
import { renderReport } from "../application/report.js";
import { FileReadingBugError } from "../application/tool-bugs.js";
import { terminalSafeText } from "../domain/terminal-text.js";
import { type CliRequest, parseCliArguments } from "./cli-arguments.js";
import {
  HELP_TEXT,
  logError,
  logNote,
  readingBugError,
  rootError,
  usageError,
} from "./cli-text.js";

/** Everything the command takes from the process, so tests run it with fakes. */
export interface CliDependencies {
  readonly version: string;
  readonly cwd: string;
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
  readonly inspectRoot: (root: string) => Promise<ProjectRootState>;
  readonly createFiles: (root: string, logger: Logger) => ProjectFiles;
  readonly createLogger: (path: string | undefined) => {
    readonly logger: Logger;
    readonly path: string;
  };
  readonly rewriter: CallbackRewriter;
  readonly scanner: SourceStringScanner;
  readonly readers: DocumentReaders;
  readonly resolvePath: (cwd: string, path: string) => string;
}

export const EXIT_CODES = { success: 0, failure: 1, usage: 2 } as const;

function parseRequest(
  argv: readonly string[],
  dependencies: CliDependencies,
): CliRequest | undefined {
  try {
    return parseCliArguments(argv);
  } catch (error) {
    // parseArgs reports unknown options and stray positionals as a TypeError.
    if (error instanceof TypeError) {
      dependencies.writeStderr(usageError(error.message));
      return undefined;
    }
    throw error;
  }
}

type MigrateRequest = Extract<CliRequest, { kind: "migrate" }>;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** What the command prints for a run that stopped: a bug names the file it was reading. */
const failureText = (error: unknown): string =>
  error instanceof FileReadingBugError
    ? readingBugError(error.path, error.bug)
    : errorMessage(error);

/**
 * The log is created before any file is read, so a log that cannot be written (a parent that is
 * a file, a read-only folder) stops the run before it changes anything.
 */
function openLog(
  request: MigrateRequest,
  dependencies: CliDependencies,
): ReturnType<CliDependencies["createLogger"]> | undefined {
  try {
    return dependencies.createLogger(request.logPath);
  } catch (error) {
    dependencies.writeStderr(logError(request.logPath, errorMessage(error)));
    return undefined;
  }
}

/** Migrate the project in `root`; resolves to the exit code. */
async function migrateRoot(
  request: MigrateRequest,
  root: string,
  logger: Logger,
  dependencies: CliDependencies,
): Promise<number> {
  const rootState = await dependencies.inspectRoot(root);
  if (rootState !== "directory") {
    logger.warn("root_unusable", { root, rootState });
    dependencies.writeStderr(rootError(root, rootState));
    return EXIT_CODES.failure;
  }
  const files = dependencies.createFiles(root, logger);
  const { rewriter, scanner, readers } = dependencies;
  const input = { version: dependencies.version, isWrite: request.isWrite };
  const migration = await migrateProject({ files, rewriter, scanner, readers, logger }, input);
  dependencies.writeStdout(renderReport(migration));
  // A file that a bug of the tool left as it was is not migrated: the run did not finish its job.
  const hasBug = migration.skipped.some((file) => file.reason.kind === "migration-bug");
  return migration.write.kind === "failed" || hasBug ? EXIT_CODES.failure : EXIT_CODES.success;
}

async function runMigration(
  request: MigrateRequest,
  dependencies: CliDependencies,
): Promise<number> {
  const log = openLog(request, dependencies);
  if (log === undefined) {
    return EXIT_CODES.failure;
  }
  const { logger, path } = log;
  const root = dependencies.resolvePath(dependencies.cwd, request.root ?? ".");
  try {
    return await migrateRoot(request, root, logger, dependencies);
  } catch (error) {
    const message = errorMessage(error);
    logger.warn("migration_failed", { root, message });
    // The message of a failed read or parse quotes a file name or text of the project.
    dependencies.writeStderr(`${terminalSafeText(failureText(error))}\n`);
    return EXIT_CODES.failure;
  } finally {
    dependencies.writeStdout(logNote(path));
  }
}

/** Run the command; resolves to the exit code. */
export async function runCli(
  argv: readonly string[],
  dependencies: CliDependencies,
): Promise<number> {
  const request = parseRequest(argv, dependencies);
  if (request === undefined) {
    return EXIT_CODES.usage;
  }
  if (request.kind === "help") {
    dependencies.writeStdout(HELP_TEXT);
    return EXIT_CODES.success;
  }
  if (request.kind === "version") {
    dependencies.writeStdout(`${dependencies.version}\n`);
    return EXIT_CODES.success;
  }
  return runMigration(request, dependencies);
}
