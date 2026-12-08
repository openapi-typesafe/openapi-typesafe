import type { StepFiles } from "./ci-step-files.js";
import { commandRoles } from "./command-roles.js";
import { projectPathFrom } from "./relative-references.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The project's scripts that a GitHub step runs (`./setup.sh`, `bash scripts/env.sh`, a
 * `package.json` script by `npm run setup`): a script runs in a process of its own, but what it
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
/** The package managers that run a `package.json` script by `run NAME`. */
const PACKAGE_RUNNERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUN_COMMANDS: ReadonlySet<string> = new Set(["run", "run-script"]);
/** npm runs `preNAME` before a script and `postNAME` after it. */
const NPM = "npm";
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

/** The `package.json` scripts a package manager runs for `run NAME`, in order, or none. */
function packageScriptNames(program: string, rest: readonly string[]): string[] {
  const [command, name] = rest.filter((word) => !word.startsWith(OPTION_PREFIX));
  if (!PACKAGE_RUNNERS.has(program) || command === undefined || name === undefined) {
    return [];
  }
  if (!RUN_COMMANDS.has(command)) {
    return [];
  }
  return program === NPM ? [`${PRE_SCRIPT}${name}`, name, `${POST_SCRIPT}${name}`] : [name];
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
  const index = commandRoles(words).program;
  const program = index === undefined ? undefined : words[index]?.value;
  if (program === undefined || index === undefined) {
    return [];
  }
  const rest = words.slice(index + 1).map((word) => word.value);
  const packaged = packageScriptNames(program, rest);
  if (packaged.length > 0) {
    return packaged.flatMap((name) => textsOf(files.packageScript(name)));
  }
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
