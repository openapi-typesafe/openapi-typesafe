import { commandRoles } from "./command-roles.js";
import { projectPathFrom } from "./relative-references.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The project's scripts that a GitHub step runs (`./setup.sh`, `bash scripts/env.sh`): a
 * script runs in a process of its own, but what it writes to `$GITHUB_ENV` reaches the later
 * steps as the step's own writes do (github-step-shells.ts). A step runs in the project's root,
 * and so does each script it runs.
 */

/** How a project file reads, by its project path; undefined where the plan did not read it. */
export type ReadScript = (path: string) => SourcedRead | undefined;

/** The programs that run a script file named by their first word that is no option. */
const SCRIPT_RUNNERS: ReadonlySet<string> = new Set([
  "bash",
  "sh",
  "dash",
  "zsh",
  "ksh",
  ".",
  "source",
]);
const OPTION_PREFIX = "-";
/** The option that gives a shell its code as a word, not as a file. */
const CODE_OPTION = "-c";
const PATH_SEPARATOR = "/";
const PROJECT_ROOT = "";

/** The file a command runs as a script, as written, or undefined for none. */
function scriptWord(invocation: Invocation): string | undefined {
  const { words } = invocation;
  const index = commandRoles(words).program;
  const program = index === undefined ? undefined : words[index]?.value;
  if (program === undefined || index === undefined) {
    return undefined;
  }
  if (!SCRIPT_RUNNERS.has(program)) {
    return program.includes(PATH_SEPARATOR) ? program : undefined;
  }
  const rest = words.slice(index + 1).map((word) => word.value);
  const file = rest.find((word) => !word.startsWith(OPTION_PREFIX));
  return rest.includes(CODE_OPTION) ? undefined : file;
}

/** A project script that a command runs, read: where the command starts, and the text. */
export interface RunScript {
  readonly at: number;
  readonly text: string;
}

/** The project scripts that the commands of a step run and the plan read, in order. */
export function runScripts(invocations: readonly Invocation[], read: ReadScript): RunScript[] {
  return invocations.flatMap((invocation) => {
    const written = scriptWord(invocation);
    const path = written === undefined ? undefined : projectPathFrom(PROJECT_ROOT, written);
    const found = path === undefined ? undefined : read(path);
    const at = invocation.words[0]?.start ?? 0;
    return found?.kind === "read" ? [{ at, text: found.text }] : [];
  });
}
