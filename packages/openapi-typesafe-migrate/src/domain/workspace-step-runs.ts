import type { FolderPackage, StepFiles, TurboTasks, WorkspaceRun } from "./ci-step-files.js";
import { appendAll } from "./list-append.js";
import type { ScriptCall } from "./package-script-calls.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The scripts a call across the workspace runs (`turbo run build`, `pnpm -r build`): the script
 * of that name of each package, with its `pre` and `post` scripts, and for turbo the tasks its
 * `turbo.json` files make a task depend on. A turbo filter of plain package names
 * (`--filter=api`) runs the tasks of those packages only, unless a task runs in other packages
 * (`^build`, `web#build`). Each call is read once for all the steps that make it.
 */

/** npm runs `preNAME` before a script and `postNAME` after it; other managers may. */
const PRE_SCRIPT = "pre";
const POST_SCRIPT = "post";
const UNKNOWN_RUN: WorkspaceRun = { text: undefined, folder: undefined };
const NO_TASKS: TurboTasks = { names: new Set(), isElsewhere: false };
const TURBO = "turbo";
const NX = "nx";
const KEY_SEPARATOR = "\n";
/** The key of the runs of the tasks every task depends on; no script name holds a newline. */
const DEPENDED_KEY = "\n";

/** The texts a read gives: its own, none for a missing file, unknown text otherwise. */
export const textsOf = (found: SourcedRead | undefined): (string | undefined)[] => {
  if (found === undefined || found.kind === "missing") {
    return [];
  }
  return [found.kind === "read" ? found.text : undefined];
};

/** The texts of a script of a package and of its `pre` and `post` scripts, in order. */
export const namedTexts = (found: FolderPackage, name: string): (string | undefined)[] =>
  [`${PRE_SCRIPT}${name}`, name, `${POST_SCRIPT}${name}`].flatMap((one) =>
    textsOf(found.script(one)),
  );

/** The scripts a call of a script across the workspace runs, by the runner that calls it. */
export function workspaceRuns(
  call: ScriptCall,
  runner: string,
  files: StepFiles,
): readonly WorkspaceRun[] {
  const key = [runner, call.name, ...(call.packages ?? [])].join(KEY_SEPARATOR);
  const known = files.workspaceRuns?.get(key);
  if (known !== undefined) {
    return known;
  }
  const found = runsOf(call, runner, files);
  files.workspaceRuns?.set(key, found);
  return found;
}

/**
 * The runs of a call, each script once where it would run more than once: a step's writes to
 * `$GITHUB_ENV` reach only the later steps, so a script writes the same lines each time, and
 * the last time decides what its names hold.
 */
function runsOf(call: ScriptCall, runner: string, files: StepFiles): readonly WorkspaceRun[] {
  const tasks = runner === TURBO ? files.turboTasks : runner === NX ? undefined : NO_TASKS;
  if (tasks === undefined) {
    return [UNKNOWN_RUN];
  }
  const selected = runner === TURBO && !tasks.isElsewhere ? call.packages : undefined;
  // The tasks a task depends on are the same for every call: read them once for all.
  const sharedKey = [DEPENDED_KEY, runner, ...(selected ?? [])].join(KEY_SEPARATOR);
  const shared = files.workspaceRuns?.get(sharedKey) ?? taskRuns(tasks.names, selected, files);
  files.workspaceRuns?.set(sharedKey, shared);
  // turbo runs the tasks a task depends on before it.
  return lastOfEach([...shared, ...taskRuns([call.name], selected, files)]);
}

/** The runs of tasks in the packages selected (every one for undefined), each script once. */
function taskRuns(
  tasks: Iterable<string>,
  selected: readonly string[] | undefined,
  files: StepFiles,
): readonly WorkspaceRun[] {
  const runs: WorkspaceRun[] = [];
  for (const task of tasks) {
    const packages = files.workspaceScripts?.(task);
    if (packages === undefined) {
      return [UNKNOWN_RUN];
    }
    for (const { folder, name, scripts } of packages) {
      if (selected === undefined || (name !== undefined && selected.includes(name))) {
        appendAll(
          runs,
          namedTexts(scripts, task).map((text) => ({ text, folder })),
        );
      }
    }
  }
  return lastOfEach(runs);
}

/** The runs with each script and folder kept at its last place only. */
function lastOfEach(runs: readonly WorkspaceRun[]): WorkspaceRun[] {
  const keyOf = ({ text, folder }: WorkspaceRun): string => JSON.stringify([folder, text]);
  const last = new Map<string, number>();
  runs.forEach((run, index) => {
    last.set(keyOf(run), index);
  });
  return runs.filter((run, index) => last.get(keyOf(run)) === index);
}
