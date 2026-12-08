import type { StepFiles } from "./ci-step-files.js";
import { commandRoles } from "./command-roles.js";
import { runsPackageManager, scriptCalls } from "./package-script-calls.js";
import { projectPathFrom } from "./relative-references.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The project's scripts that a GitHub step runs (`./setup.sh`, `bash scripts/env.sh`, a
 * `package.json` script that a package manager or a task runner runs, as package-script-calls.ts
 * reads them: `npm run setup`, `pnpm setup-env`, `yarn x`, `bun run x`, with the `pre` and
 * `post` scripts a manager may run around it): a script runs in a process of its own, but what it
 * writes to `$GITHUB_ENV` reaches the later steps as the step's own writes do
 * (github-step-shells.ts). A step runs in the project's root, and so does each script it runs.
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
const PROJECT_ROOT = "";

/** The file a command runs as a script, as written, or undefined for none. */
function scriptWord(program: string, rest: readonly string[]): string | undefined {
  if (!SCRIPT_RUNNERS.has(program)) {
    return program.includes(PATH_SEPARATOR) ? program : undefined;
  }
  const file = rest.find((word) => !word.startsWith(OPTION_PREFIX));
  return rest.includes(CODE_OPTION) ? undefined : file;
}

/**
 * The texts of the `package.json` scripts a command runs, in order, with their `pre` and
 * `post` scripts; one unknown text for a call across the workspace, or for a manager call where
 * the root manifest is not read. Undefined for a command that runs no script.
 */
function packageScriptTexts(values: readonly string[], files: StepFiles) {
  if (files.scripts === undefined) {
    return runsPackageManager(values) ? [undefined] : undefined;
  }
  const calls = scriptCalls(values, files.scripts);
  if (calls.length === 0) {
    return undefined;
  }
  return calls.flatMap(({ name, isWorkspace }) =>
    isWorkspace
      ? [undefined]
      : [`${PRE_SCRIPT}${name}`, name, `${POST_SCRIPT}${name}`].flatMap((one) =>
          textsOf(files.packageScript(one)),
        ),
  );
}

/**
 * A project script that a command runs: where the command starts, and the text; undefined text
 * for a script the tool cannot read, which may write any name.
 */
export interface RunScript {
  readonly at: number;
  readonly text: string | undefined;
}

/** The texts a read gives: its own, none for a missing file, unknown text otherwise. */
const textsOf = (found: SourcedRead | undefined): (string | undefined)[] => {
  if (found === undefined || found.kind === "missing") {
    return [];
  }
  return [found.kind === "read" ? found.text : undefined];
};

/** The texts of the scripts one command runs, in order. */
function commandScripts(invocation: Invocation, files: StepFiles): (string | undefined)[] {
  const { words } = invocation;
  // The words as written: command-roles.ts reads `pnpm x` and `yarn x` as launchers of `x`,
  // where a script of that name runs first (package-script-calls.ts).
  const packaged = packageScriptTexts(
    words.map((word) => word.value),
    files,
  );
  if (packaged !== undefined) {
    return packaged;
  }
  const index = commandRoles(words).program;
  const program = index === undefined ? undefined : words[index]?.value;
  if (program === undefined || index === undefined) {
    return [];
  }
  const rest = words.slice(index + 1).map((word) => word.value);
  const written = scriptWord(program, rest);
  const path = written === undefined ? undefined : projectPathFrom(PROJECT_ROOT, written);
  return path === undefined ? [] : textsOf(files.readScript(path)).filter(isText);
}

const isText = (text: string | undefined): text is string => text !== undefined;

/** The project scripts that the commands of a step run, in order. */
export function runScripts(invocations: readonly Invocation[], files: StepFiles): RunScript[] {
  return invocations.flatMap((invocation) => {
    const at = invocation.words[0]?.start ?? 0;
    return commandScripts(invocation, files).map((text) => ({ at, text }));
  });
}
