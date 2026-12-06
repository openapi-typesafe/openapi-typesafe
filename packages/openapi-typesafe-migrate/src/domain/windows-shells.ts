import type { DocumentString } from "./config-documents.js";
import { type DocumentPath, keyAbove } from "./config-tree.js";
import { type PathPrefixes, pathPrefixes } from "./path-prefixes.js";
import { commandLineWords, programName } from "./program-shells.js";
import { type StepShellOf, shellScopes, stepShells } from "./step-shells.js";

/**
 * Whether cmd.exe or PowerShell runs a CI command value, where the file says so: the nearest
 * `shell` above it (of its step, its job, a default, an executor; step-shells.ts), else the
 * runner of a GitHub Actions job (`runs-on: windows-latest`), whose default shell is PowerShell.
 * A runner the file names by an expression (`${{ matrix.os }}`) is not known, so its scripts are
 * read as a POSIX shell reads them, and a Windows path there gets a step (program-paths.ts).
 */

const WINDOWS_SHELLS: ReadonlySet<string> = new Set(["cmd", "pwsh", "powershell"]);
/** The key of a GitHub Actions job that names its runner, a string or a list of labels. */
const RUNS_ON_KEY = "runs-on";
/** A runner label of Windows: GitHub's `windows-latest`, `windows-2025`, a self-hosted label. */
const WINDOWS_RUNNER_RE = /windows/i;
/** The key of a GitLab CI job that picks its runner by the tags of the runner. */
const TAGS_KEY = "tags";
/**
 * The tags of GitLab's hosted Windows runners, whose shell is PowerShell: "Hosted runners on
 * Windows" (https://docs.gitlab.com/ci/runners/hosted_runners/windows/) lists the machine
 * type `saas-windows-medium-amd64` and says the runners use PowerShell as their shell. A tag of
 * a project's own runner says nothing of its shell, so such a job is read as POSIX (a step).
 */
const GITLAB_WINDOWS_TAGS: ReadonlySet<string> = new Set(["saas-windows-medium-amd64"]);

/** Whether the words of a shell setting run cmd.exe or PowerShell (`["cmd.exe", "/c"]`). */
export const isWindowsShellProgram = (words: readonly string[]): boolean =>
  WINDOWS_SHELLS.has(programName(words).toLowerCase());

/** Whether a CI command value runs in cmd.exe or PowerShell (above). */
export type WindowsShellOf = (value: DocumentString) => boolean;

/**
 * How many levels above a runner label its `runs-on` key may be: the string itself, an item of
 * its list, or an item of the `labels` list of its map (`runs-on: { labels: [windows] }`).
 */
const RUNNER_LABEL_DEPTH = 3;

/**
 * The levels between a string and the `runs-on` key above it, or undefined. Only these few
 * parents are walked: a key path is built only for a runner label, never for every string (a
 * deep chain of aliases would cost square work; config-tree.ts).
 */
function runsOnLevel(value: DocumentString): number | undefined {
  for (let level = 0; level < RUNNER_LABEL_DEPTH; level += 1) {
    if (keyAbove(value.place, level) === RUNS_ON_KEY) {
      return level;
    }
  }
  return undefined;
}

/**
 * The levels between a string that names a Windows runner and its job's key for the runner
 * (`runs-on` above, or a GitLab tag of a hosted Windows runner), or undefined.
 */
function windowsRunnerLevel(value: DocumentString): number | undefined {
  const level = runsOnLevel(value);
  if (level !== undefined) {
    return WINDOWS_RUNNER_RE.test(value.value) ? level : undefined;
  }
  // GitLab writes `tags` as a list; one tag of a hosted Windows runner picks it.
  const isTag = keyAbove(value.place, 1) === TAGS_KEY || keyAbove(value.place, 0) === TAGS_KEY;
  if (!isTag || !GITLAB_WINDOWS_TAGS.has(value.value)) {
    return undefined;
  }
  return keyAbove(value.place, 0) === TAGS_KEY ? 0 : 1;
}

/** The jobs whose runner is a Windows runner, by the path of the job. */
function windowsRunners(strings: readonly DocumentString[]): PathPrefixes<true> {
  return pathPrefixes(
    strings.flatMap((value): [DocumentPath, true][] => {
      const level = windowsRunnerLevel(value);
      if (level === undefined) {
        return [];
      }
      const job = value.path.slice(0, value.path.length - 1 - level);
      // A `runs-on` at the top of the file belongs to no job.
      return job.length === 0 ? [] : [[job, true]];
    }),
  );
}

/** Whether cmd.exe or PowerShell runs each command value, by the shells above it (above). */
export function windowsShells(
  strings: readonly DocumentString[],
  shells: PathPrefixes<string>,
): WindowsShellOf {
  const runners = windowsRunners(strings);
  return (value) => {
    const shell = shells.nearestAbove(value.place)?.entry;
    return shell === undefined
      ? runners.nearestAbove(value.place) !== undefined
      : isWindowsShellProgram(commandLineWords(shell));
  };
}

/** The shells of the command values of a CI file: another program's, and cmd.exe or PowerShell. */
export function commandShells(strings: readonly DocumentString[]): {
  readonly shellOf: StepShellOf;
  readonly isWindowsShell: WindowsShellOf;
} {
  const scopes = shellScopes(strings);
  return { shellOf: stepShells(scopes), isWindowsShell: windowsShells(strings, scopes) };
}
