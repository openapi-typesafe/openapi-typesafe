import { isAbsolute, relative, sep } from "node:path";
import type { UncommittedFiles } from "../../application/ports.js";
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

/** The settings that switch the named filters off. */
const filtersOff = (keys: readonly string[]): GitConfigEntry[] =>
  keys.map((key) => [key, key.endsWith(REQUIRED_SUFFIX) ? OFF : NO_COMMAND]);

/** The uncommitted files in the folder of `command`, but the log at `logPath` (above). */
export async function uncommittedFiles(
  command: HardenedGitCommand,
  run: GitProcess,
  logPath: string,
): Promise<UncommittedFiles> {
  const filters = await run(hardenedInvocation(command, FILTER_KEYS_ARGUMENTS));
  if (filters.kind === "failed") {
    return failed(filters);
  }
  if (filters.exitCode !== 0 && filters.exitCode !== NO_SETTING_EXIT_CODE) {
    return failed(filters);
  }
  const config = filtersOff(records(filters.output));
  const paths = withoutLog(command.directory, logPath);
  const status = await run(
    hardenedInvocation({ ...command, config }, [...STATUS_ARGUMENTS, ...paths]),
  );
  return status.kind === "failed" || status.exitCode !== 0
    ? failed(status)
    : { kind: "counted", count: records(status.output).length };
}
