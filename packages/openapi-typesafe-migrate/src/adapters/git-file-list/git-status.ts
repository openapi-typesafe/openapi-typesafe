import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { UncommittedFiles } from "../../application/ports.js";
import type { GitFileSystem } from "./git-locations.js";
import {
  type GitConfigEntry,
  type GitProcess,
  type GitRun,
  type HardenedGitCommand,
  hardenedInvocation,
} from "./git-process.js";

/**
 * The files of a folder that git sees as changed or untracked, counted before the tool writes.
 *
 * `git status` compares contents, and for that it would run the filters that a config names
 * (`filter.<name>.clean`, `.process`), so the filters are listed first and switched off by name:
 * the tool runs no command from a config it does not trust (git-process.ts). A file of such a
 * filter whose time changed then counts as changed, which is one notice too many at worst.
 *
 * The tool writes in the submodules of a project too. Each is asked on its own, with the same
 * care, since the git of the repository around it would run a git with the config of the submodule.
 */

/** The settings that name a command of a filter, or make its failure stop git. */
const FILTER_KEYS_ARGUMENTS = [
  "config",
  "--null",
  "--name-only",
  "--get-regexp",
  String.raw`^filter\..*\.(clean|process|required)$`,
] as const;
/** `git config --get-regexp` exits with 1 when no setting matches. */
const NO_SETTING_EXIT_CODE = 1;
const REQUIRED_SUFFIX = ".required";
const OFF = "false";
const NO_COMMAND = "";
const RECORD_END = "\0";

/**
 * `--no-optional-locks` keeps git from writing the index, which would run a hook of the repository;
 * `--ignore-submodules=dirty` keeps it from running a git in each submodule, with its config.
 */
const STATUS_ARGUMENTS = [
  "--no-optional-locks",
  "status",
  "--porcelain",
  "-z",
  "--untracked-files=all",
  "--no-renames",
  "--ignore-submodules=dirty",
  "--",
  ".",
] as const;
/** The index lists a submodule as an entry of this mode: `160000 <object> 0\t<path>`. */
const INDEX_ARGUMENTS = ["ls-files", "--stage", "-z", "--", "."] as const;
const SUBMODULE_MODE = "160000 ";
const PATH_MARK = "\t";
const PARENT = "..";

const records = (output: string): string[] =>
  output.split(RECORD_END).filter((record) => record !== "");

const failed = (run: GitRun): UncommittedFiles => ({
  kind: "unavailable",
  reason: run.kind === "failed" ? run.reason : run.errors || `exit code ${run.exitCode}`,
});

/** The pathspec that leaves out the tool's own log, where it is in the folder. */
function withoutLog(directory: string, logPath: string): string[] {
  const path = relative(directory, logPath);
  const isOutside = path === PARENT || path.startsWith(`${PARENT}${sep}`) || isAbsolute(path);
  return isOutside ? [] : [`:(exclude,literal)${path.replaceAll(sep, "/")}`];
}

/** A path with the links in its folder resolved, as git names it; the file may not exist yet. */
async function realFilePath(path: string, fileSystem: GitFileSystem): Promise<string> {
  const folder = dirname(path);
  return join((await fileSystem.realPath(folder)) ?? folder, basename(path));
}

/** The folders of the submodules that the index under a folder lists. */
const submodulePaths = (index: string): string[] =>
  records(index)
    .filter((record) => record.startsWith(SUBMODULE_MODE))
    .map((record) => record.slice(record.indexOf(PATH_MARK) + PATH_MARK.length));

/**
 * Whether a folder under `parent` is there as written: one behind a link is another repository, or
 * the project again, which the count would enter without end.
 */
async function isRealFolder(
  parent: string,
  path: string,
  fileSystem: GitFileSystem,
): Promise<boolean> {
  const real = await fileSystem.realPath(join(parent, path));
  return real !== undefined && real === join((await fileSystem.realPath(parent)) ?? parent, path);
}

/** The settings that switch the named filters off. */
const filtersOff = (keys: readonly string[]): GitConfigEntry[] =>
  keys.map((key) => [key, key.endsWith(REQUIRED_SUFFIX) ? OFF : NO_COMMAND]);

/** What the uncommitted files are counted with. */
export interface StatusContext {
  readonly run: GitProcess;
  readonly fileSystem: GitFileSystem;
  /** The log of the tool, which does not count. */
  readonly logPath: string;
  /** The folder whose repository a folder is in, or undefined for none. */
  readonly workTreeOf: (directory: string) => Promise<string | undefined>;
}

/** The uncommitted files in the folder of `command` and in its submodules (above). */
export async function uncommittedFiles(
  command: HardenedGitCommand,
  context: StatusContext,
): Promise<UncommittedFiles> {
  const own = await ownFiles(command, context);
  if (own.kind === "unavailable") {
    return own;
  }
  const index = await context.run(hardenedInvocation(command, INDEX_ARGUMENTS));
  if (index.kind === "failed" || index.exitCode !== 0) {
    return failed(index);
  }
  let { count } = own;
  for (const path of submodulePaths(index.output)) {
    const directory = join(command.directory, path);
    // A submodule that is not checked out is an empty folder of the repository around it.
    if (
      (await isRealFolder(command.directory, path, context.fileSystem)) &&
      (await context.workTreeOf(directory)) === directory
    ) {
      const nested = await uncommittedFiles(
        { ...command, directory, workTree: directory },
        context,
      );
      if (nested.kind === "unavailable") {
        return nested;
      }
      count += nested.count;
    }
  }
  return { kind: "counted", count };
}

/** The uncommitted files of one repository in the folder of `command`. */
async function ownFiles(
  command: HardenedGitCommand,
  { run, fileSystem, logPath }: StatusContext,
): Promise<UncommittedFiles> {
  const filters = await run(hardenedInvocation(command, FILTER_KEYS_ARGUMENTS));
  if (filters.kind === "failed") {
    return failed(filters);
  }
  if (filters.exitCode !== 0 && filters.exitCode !== NO_SETTING_EXIT_CODE) {
    return failed(filters);
  }
  const config = filtersOff(records(filters.output));
  const directory = (await fileSystem.realPath(command.directory)) ?? command.directory;
  const paths = withoutLog(directory, await realFilePath(logPath, fileSystem));
  const status = await run(
    hardenedInvocation({ ...command, config }, [...STATUS_ARGUMENTS, ...paths]),
  );
  return status.kind === "failed" || status.exitCode !== 0
    ? failed(status)
    : { kind: "counted", count: records(status.output).length };
}
