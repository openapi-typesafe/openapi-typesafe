import type { FolderPackage, StepFiles } from "./ci-step-files.js";
import { commandRoles } from "./command-roles.js";
import { makeCall } from "./make-step-calls.js";
import { reachedRecipes } from "./make-step-recipes.js";
import { runsPackageManager, runsScriptsByName, scriptCalls } from "./package-script-calls.js";
import { projectPathFrom } from "./relative-references.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import { folderTimeline } from "./shell-policy/folder-timeline.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The project's scripts that a GitHub step runs (`./setup.sh`, `bash scripts/env.sh`, a
 * `package.json` script that a package manager or a task runner runs, as package-script-calls.ts
 * reads them: `npm run setup`, `pnpm setup-env`, `yarn x`, `bun run x`, with the `pre` and
 * `post` scripts a manager may run around it): a script runs in a process of its own, but what it
 * writes to `$GITHUB_ENV` reaches the later steps as the step's own writes do
 * (github-step-shells.ts). A step runs in its working directory, the project's root without one,
 * and each command from the folder it is in there.
 */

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
/** npm runs `preNAME` before a script and `postNAME` after it; other managers may. */
const PRE_SCRIPT = "pre";
const POST_SCRIPT = "post";
const OPTION_PREFIX = "-";
/** The option that gives a shell its code as a word, not as a file. */
const CODE_OPTION = "-c";
const PATH_SEPARATOR = "/";
/** The options that name the folder a package manager runs in (`pnpm -C x`, `npm --prefix x`). */
const FOLDER_OPTIONS: ReadonlySet<string> = new Set(["-C", "--dir", "--cwd", "--prefix"]);
const OPTION_VALUE = "=";
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
/** A path with an expansion, a glob, a brace, a tilde or an escape is not plain text. */
const NOT_PLAIN_RE = /[$`*?[\]{}~\\]/;
const TRAILING_SEPARATOR_RE = /\/$/;
/** Programs that run the recipes of a Makefile (`make setup-env`, `make -C web`). */
const RECIPE_RUNNERS: ReadonlySet<string> = new Set(["make", "gmake"]);

/** The file a command runs as a script, as written, or undefined for none. */
function scriptWord(program: string, rest: readonly string[]): string | undefined {
  if (!SCRIPT_RUNNERS.has(program)) {
    return program.includes(PATH_SEPARATOR) ? program : undefined;
  }
  const file = rest.find((word) => !word.startsWith(OPTION_PREFIX));
  return rest.includes(CODE_OPTION) ? undefined : file;
}

/**
 * The `package.json` scripts a command runs in a folder, in order, with their `pre` and `post`
 * scripts, each in its package's folder: a call across the workspace runs the script of that
 * name of each package (and `turbo run` the tasks its tasks depend on too). One unknown text
 * for a manager call where the folder (`pnpm -C x`, `yarn --cwd x`, `npm --prefix x`) or a
 * manifest is not known, or an nx target, which may run a command of nx's own config.
 * Undefined for a command that runs no script.
 */
function packageScripts(values: readonly string[], files: StepFiles, folder: Folder) {
  const at = folder === undefined ? undefined : managerFolder(values, folder);
  const found = at === undefined ? undefined : files.packageIn(at);
  if (found === undefined || at === undefined) {
    return runsScriptsByName(values) ? [UNKNOWN_RUN] : undefined;
  }
  const calls = scriptCalls(values, found.scripts);
  if (calls.length === 0) {
    return undefined;
  }
  const runner = programName(values);
  return calls.flatMap(({ name, isWorkspace }) =>
    isWorkspace
      ? workspaceRuns(name, runner, files)
      : namedTexts(found, name).map((text) => ({ text, folder: at })),
  );
}

/** The texts of a script of a package and of its `pre` and `post` scripts, in order. */
const namedTexts = (found: FolderPackage, name: string): (string | undefined)[] =>
  [`${PRE_SCRIPT}${name}`, name, `${POST_SCRIPT}${name}`].flatMap((one) =>
    textsOf(found.script(one)),
  );

/** The scripts a call of `name` across the workspace runs, by the runner that calls it. */
function workspaceRuns(name: string, runner: string, files: StepFiles): ScriptRun[] {
  if (runner === NX) {
    return [UNKNOWN_RUN];
  }
  const tasks = runner === TURBO ? files.turboTasks : NO_TASKS;
  if (tasks === undefined) {
    return [UNKNOWN_RUN];
  }
  const runs: ScriptRun[] = [];
  for (const task of new Set([name, ...tasks])) {
    const packages = files.workspaceScripts?.(task);
    if (packages === undefined) {
      return [UNKNOWN_RUN];
    }
    for (const { folder, scripts } of packages) {
      runs.push(...namedTexts(scripts, task).map((text) => ({ text, folder })));
    }
  }
  return runs;
}

/**
 * The recipes a `make` command runs (make-step-calls.ts, make-step-recipes.ts), in the folder
 * its `-C` options name; none without a Makefile there, as make stops before any recipe.
 */
function makeRuns(words: readonly string[], files: StepFiles, folder: Folder): ScriptRun[] {
  const call = makeCall(words);
  let at = folder;
  for (const directory of call.kind === "read" ? call.directories : []) {
    at = at === undefined ? undefined : folderFrom(at, directory);
  }
  const read = at === undefined ? undefined : files.makefileIn?.(at);
  if (call.kind === "unknown" || read === undefined || read.kind === "unknown") {
    return [UNKNOWN_RUN];
  }
  const texts = read.kind === "read" ? reachedRecipes(read.text, call.goals) : [];
  return texts.map((text) => ({ text, folder: at }));
}

/** The program a command runs by name, without its folder. */
function programName(values: readonly string[]): string {
  const program = values.find((value) => !ASSIGNMENT_RE.test(value)) ?? "";
  return program.split(PATH_SEPARATOR).at(-1) ?? "";
}

/** A project folder (`""` for the root), or undefined for one the tool does not know. */
type Folder = string | undefined;

/**
 * The folder a manager call runs in: the one an option names (`-C x`, `--dir=x`, `--cwd x`,
 * `--prefix x`), from `folder`, else `folder`; undefined for one the tool cannot read.
 */
function managerFolder(values: readonly string[], folder: string): Folder {
  if (!runsPackageManager(values)) {
    return folder;
  }
  const start = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  for (let at = start + 1; at < values.length; at += 1) {
    const value = values[at] as string;
    if (!value.startsWith(OPTION_PREFIX)) {
      return folder;
    }
    const [option = "", written] = value.split(OPTION_VALUE, 2);
    if (FOLDER_OPTIONS.has(option)) {
      return folderFrom(folder, written ?? values[at + 1]);
    }
  }
  return folder;
}

/** The project folder a plain relative path names from `folder`, or undefined. */
function folderFrom(folder: string, written: string | undefined): Folder {
  if (written === undefined || NOT_PLAIN_RE.test(written) || written.startsWith(PATH_SEPARATOR)) {
    return undefined;
  }
  return projectPathFrom(folder, `${written}${PATH_SEPARATOR}`)?.replace(TRAILING_SEPARATOR_RE, "");
}

/**
 * A project script that a command runs: where the command starts, and the text; undefined text
 * for a script the tool cannot read, which may write any name.
 */
export interface RunScript {
  readonly at: number;
  readonly text: string | undefined;
  /** The folder the script runs in, where the tool knows it. */
  readonly folder: Folder;
}

/** The texts a read gives: its own, none for a missing file, unknown text otherwise. */
const textsOf = (found: SourcedRead | undefined): (string | undefined)[] => {
  if (found === undefined || found.kind === "missing") {
    return [];
  }
  return [found.kind === "read" ? found.text : undefined];
};

/**
 * The scripts one command runs in a folder, in order; an unknown text for a script file in a
 * folder the tool does not know.
 */
function commandScripts(invocation: Invocation, files: StepFiles, folder: Folder): ScriptRun[] {
  const { words } = invocation;
  // The words as written: command-roles.ts reads `pnpm x` and `yarn x` as launchers of `x`,
  // where a script of that name runs first (package-script-calls.ts).
  const values = words.map((word) => word.value);
  const index = commandRoles(words).program;
  // A runner that a launcher starts (`npx turbo run x`) runs scripts as it would alone.
  const launched = index === undefined || index === 0 ? undefined : values.slice(index);
  const packaged =
    packageScripts(values, files, folder) ??
    (launched === undefined ? undefined : packageScripts(launched, files, folder));
  if (packaged !== undefined) {
    return packaged;
  }
  const program = index === undefined ? undefined : words[index]?.value;
  const rest = values.slice((index ?? 0) + 1);
  if (RECIPE_RUNNERS.has(program?.split(PATH_SEPARATOR).at(-1) ?? "")) {
    return makeRuns(rest, files, folder);
  }
  const written = program === undefined ? undefined : scriptWord(program, rest);
  if (written === undefined || folder === undefined) {
    return written === undefined ? [] : [UNKNOWN_RUN];
  }
  const path = projectPathFrom(folder, written);
  const texts = path === undefined ? [] : textsOf(files.readScript(path)).filter(isText);
  return texts.map((text) => ({ text, folder }));
}

const isText = (text: string | undefined): text is string => text !== undefined;

/** A script a command runs: its text (undefined where unknown) and the folder it runs in. */
interface ScriptRun {
  readonly text: string | undefined;
  readonly folder: Folder;
}

const UNKNOWN_RUN: ScriptRun = { text: undefined, folder: undefined };
const NO_TASKS: ReadonlySet<string> = new Set();
const TURBO = "turbo";
const NX = "nx";

/**
 * The project scripts that the commands of a step run, in order, each from the folder it runs
 * in: the step's (`working-directory`), after the `cd` and `pushd` before it (folder-timeline.ts).
 */
export function runScripts(
  invocations: readonly Invocation[],
  files: StepFiles,
  folder: Folder,
): RunScript[] {
  const foldersAt =
    folder === undefined
      ? () => undefined
      : folderTimeline(invocations, { folders: [folder] }, false);
  return invocations.flatMap((invocation) => {
    const at = invocation.words[0]?.start ?? 0;
    const [here, ...others] = foldersAt(at) ?? [];
    const current = others.length === 0 ? here : undefined;
    return commandScripts(invocation, files, current).map((run) => ({ at, ...run }));
  });
}
