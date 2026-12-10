import { PACKAGE_MANAGER_OPTIONS } from "./command-launchers.js";
import { baseNameOf, launchedWords } from "./launched-words.js";
import {
  type CallPlace,
  type ManagerInvocation,
  readManagerInvocation,
} from "./manager-invocations.js";
import { isOwnManagerCommand } from "./manager-own-commands.js";
import { filledPlaceholders, runnerArguments } from "./runner-placeholders.js";
import { turboFilteredPackages } from "./turbo-filters.js";

/**
 * The package.json scripts that a command runs, with the words it passes on to each: the package
 * manager appends them to the script's command (npm docs, `npm run-script`; pnpm, yarn, bun,
 * turbo, nx and lerna do the same), each by its own rule of which words are its own options
 * (npm keeps them all, nx only those it knows, turbo and lerna all before `--`). A call in the
 * same package (`npm run gen -- -it`, `pnpm gen -it`, `run-s "gen -- -it"`) names a script of
 * its own manifest; a call across a workspace
 * (`pnpm -r gen`, `pnpm --filter a gen`, `yarn workspace a gen`, `yarn workspaces foreach run
 * gen`, `npm run gen --workspaces`, `turbo run gen`, `nx run a:gen`, `lerna run gen`) names a
 * script of any package of the project.
 */

/** A script that a command runs, the words it passes on, and whether it is another package's. */
export interface ScriptCall {
  readonly name: string;
  readonly passed: readonly string[];
  readonly isWorkspace: boolean;
  /** The packages a call across the workspace runs in, by name; undefined for every package. */
  readonly packages?: readonly string[] | undefined;
  /** The workspaces an npm call names (`-w p/a`): folders, or package names. */
  readonly folders?: readonly string[] | undefined;
  /** Where a manager call runs from its folder (manager-invocations.ts); here when undefined. */
  readonly place?: CallPlace | undefined;
}

/** The script names a command may call: its own package's, and those of the workspace. */
export interface CallableScripts {
  readonly own: ScriptNames;
  readonly workspace: ScriptNames;
}

/** A set of script names, as far as a call asks it. */
export interface ScriptNames {
  has(name: string): boolean;
}

const RESTART = "restart";
/** The npm commands that run the script of their own name (`npm t` runs `test`). */
const NPM_SCRIPT_COMMANDS: ReadonlyMap<string, string> = new Map([
  ["start", "start"],
  ["stop", "stop"],
  [RESTART, RESTART],
  ["test", "test"],
  ["t", "test"],
  ["tst", "test"],
]);
/** The pnpm commands that are another name of a script command (`pnpm t` runs `test`). */
const PNPM_ALIASES: ReadonlyMap<string, string> = new Map([
  ["t", "test"],
  ["tst", "test"],
]);
/**
 * The scripts a restart runs: npm runs `restart`, or, without one, `stop` then `start` (npm docs,
 * `npm restart`); pnpm runs `stop`, `restart` and `start`, each that the manifest has.
 */
const NPM_RESTART = ["stop", "start"];
const PNPM_RESTART = ["stop", RESTART, "start"];
const MANAGERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);
const TASK_RUNNERS: ReadonlySet<string> = new Set(["run-s", "run-p", "npm-run-all"]);
/** `concurrently` and its short name. */
const CONCURRENT_RUNNERS: ReadonlySet<string> = new Set(["concurrently", "conc"]);
/** A shortcut of `concurrently`: a manager, a script name, and the words after it. */
const CONCURRENT_SHORTCUT_RE = /^(npm|pnpm|yarn|bun):(\S+)(\s[\s\S]*)?$/;
/** The `concurrently` option that gives its words after `--` to the commands' placeholders. */
const PASSTHROUGH_OPTIONS: ReadonlySet<string> = new Set(["-P", "--passthrough-arguments"]);
const RUN = "run";
const WORKSPACE_RUNNERS: ReadonlySet<string> = new Set(["turbo", "nx", "lerna"]);
/** Options of `yarn workspaces foreach`, `turbo`, `nx` and `lerna` whose value is the next word. */
const RUNNER_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "--include",
  "--exclude",
  "--from",
  "--filter",
  "--scope",
  "--ignore",
  "--projects",
  "-p",
  "--concurrency",
]);
/** nx commands of its own, not targets: `nx g` runs nx's generators. */
const NX_COMMANDS: ReadonlySet<string> = new Set([
  ...["g", "generate", "add", "init", "migrate", "release", "reset", "show", "sync", "watch"],
  ...["list", "report", "format", "format:check", "format:write", "graph", "daemon", "exec"],
  ...["connect", "view-logs", "repair", "import", "run-many", "affected"],
]);
const NX_TARGET_OPTIONS: ReadonlySet<string> = new Set(["-t", "--target", "--targets"]);
const OPTION_PREFIX = "-";
const END_OF_OPTIONS = "--";
const TARGET_SEPARATOR = ":";
const LIST_SEPARATOR = ",";
const BLANKS_RE = /\s+/;

/** The words from the first that is no option (`--filter x`, `-s`), and the options skipped. */
function afterOptions(words: readonly string[], valueOptions = PACKAGE_MANAGER_OPTIONS) {
  let at = 0;
  while (at < words.length && (words[at] as string).startsWith(OPTION_PREFIX)) {
    at += valueOptions.has(words[at] as string) ? 2 : 1;
  }
  return { options: words.slice(0, at), rest: words.slice(at) };
}

/** The words a call passes on, without the `--` that ends the runner's own options. */
const passedOn = (words: readonly string[]): string[] =>
  words.filter((word) => word !== END_OF_OPTIONS);

/** The words after `--`, or all of them when there is none. */
const afterEnd = (words: readonly string[]): readonly string[] =>
  words.includes(END_OF_OPTIONS) ? words.slice(words.indexOf(END_OF_OPTIONS) + 1) : words;

const call = (name: string, passed: readonly string[], isWorkspace: boolean): ScriptCall[] => [
  { name, passed: passedOn(passed), isWorkspace },
];

/**
 * The script that `<manager> [run] <name>` runs, of the package or the workspace, as the package
 * manager reader reads the call (manager-invocations.ts).
 */
function managerCall(invocation: ManagerInvocation, scripts: CallableScripts): ScriptCall[] {
  const { passed, place, scope } = invocation;
  const isWorkspace = scope.kind !== "own";
  const names = isWorkspace ? scripts.workspace : scripts.own;
  const folders = scope.kind === "named" ? scope.names : undefined;
  return calledNames(invocation, names).map((name) => ({
    name,
    passed: [...passed],
    isWorkspace,
    folders,
    place,
  }));
}

/** The scripts of the manifest that a manager call runs, by its command or aliases (above). */
function calledNames(invocation: ManagerInvocation, names: ScriptNames): string[] {
  const { manager, isRun, name: first = "" } = invocation;
  if (!isRun && isOwnManagerCommand(manager, first)) {
    return [];
  }
  if (isRun || (manager !== "npm" && manager !== "pnpm")) {
    return names.has(first) ? [first] : [];
  }
  if (manager === "pnpm") {
    const named = first === RESTART ? PNPM_RESTART : [PNPM_ALIASES.get(first) ?? first];
    return named.filter((name) => names.has(name));
  }
  const name = NPM_SCRIPT_COMMANDS.get(first);
  if (name === RESTART && !names.has(RESTART)) {
    return NPM_RESTART.filter((one) => names.has(one));
  }
  return name !== undefined && names.has(name) ? [name] : [];
}

/** `yarn workspace <package> [run] <name>`, `yarn workspaces foreach … run <name>`. */
function yarnWorkspaceCall(words: readonly string[], scripts: CallableScripts): ScriptCall[] {
  const [command, ...rest] = words;
  const after =
    command === "workspace"
      ? rest.slice(1)
      : afterOptions(rest.slice(1), RUNNER_VALUE_OPTIONS).rest;
  const [first, ...more] = after;
  const [name, ...passed] = first === "run" ? more : after;
  const isForeach = command === "workspaces" && rest[0] === "foreach";
  const isCall = command === "workspace" || isForeach;
  return isCall && name !== undefined && scripts.workspace.has(name)
    ? call(name, passed, true)
    : [];
}

/** `turbo run <names…> -- <words>`, `lerna run <name> -- <words>`. */
function runnerCall(words: readonly string[], scripts: CallableScripts, isLerna: boolean) {
  const [command, ...rest] = words;
  const body = command === "run" ? rest : isLerna ? [] : words;
  const before = body.includes(END_OF_OPTIONS) ? body.slice(0, body.indexOf(END_OF_OPTIONS)) : body;
  const passed = body.includes(END_OF_OPTIONS) ? afterEnd(body) : [];
  const names = afterOptions(before, RUNNER_VALUE_OPTIONS).rest.filter((w) => !w.startsWith("-"));
  const called = isLerna ? names.slice(0, 1) : names;
  const packages = isLerna ? undefined : turboFilteredPackages(before);
  return called
    .filter((name) => scripts.workspace.has(name))
    .map((name) => ({ name, passed: passedOn(passed), isWorkspace: true, packages }));
}

/** `nx run <project>:<target> …`, `nx run-many -t <targets> …`, `nx <target> <project> …`. */
function nxCall(words: readonly string[], scripts: CallableScripts): ScriptCall[] {
  const [command = "", ...rest] = words;
  let names: string[] = [];
  if (command === "run") {
    names = [rest[0]?.split(TARGET_SEPARATOR)[1] ?? ""];
  } else if (command === "run-many" || command === "affected") {
    const at = rest.findIndex((word) => NX_TARGET_OPTIONS.has(word));
    names = at < 0 ? [] : (rest[at + 1] ?? "").split(LIST_SEPARATOR);
  } else if (!NX_COMMANDS.has(command) && !command.startsWith(OPTION_PREFIX)) {
    names = [command];
  }
  return names
    .filter((name) => scripts.workspace.has(name))
    .flatMap((name) => call(name, nxPassed(command, rest), true));
}

/**
 * The words nx passes on to a target: the options it does not know, with or without `--`
 * (`nx run a:gen -it`), not its own options, their values, nor the project word.
 */
function nxPassed(command: string, rest: readonly string[]): string[] {
  // `nx run a:gen` and `nx gen a` name the project first; `run-many` and `affected` take -t.
  const isMany = command === "run-many" || command === "affected";
  const hasProject = !isMany && rest[0] !== undefined && !rest[0].startsWith(OPTION_PREFIX);
  const words = hasProject ? rest.slice(1) : rest;
  const passed: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] as string;
    if (NX_TARGET_OPTIONS.has(word) || RUNNER_VALUE_OPTIONS.has(word)) {
      at += 1;
    } else if (word !== END_OF_OPTIONS) {
      passed.push(word);
    }
  }
  return passed;
}

/**
 * The scripts that the shortcuts of `concurrently` run: `"npm:gen -- -it"` runs `npm run gen --
 * -it` (concurrently docs, "Shortcuts"; also `pnpm:`, `yarn:` and `bun:`). Its other commands
 * are command lines, which the shell reader reads as scripts (nested-scripts.ts).
 */
function concurrentCalls(words: readonly string[], scripts: CallableScripts): ScriptCall[] {
  // With -P the words after `--` are arguments for the placeholders (runner-placeholders.ts).
  const isPassing = words.some((word) => PASSTHROUGH_OPTIONS.has(word));
  const { own, args } = isPassing ? runnerArguments(words) : { own: words, args: [] };
  return own.flatMap((word) => {
    const shortcut = CONCURRENT_SHORTCUT_RE.exec(word.trim());
    if (shortcut === null) {
      return [];
    }
    const [, manager = "", name = "", rest = ""] = shortcut;
    const written = rest.trim() === "" ? [] : rest.trim().split(BLANKS_RE);
    const passed = isPassing ? filledPlaceholders(written, args) : written;
    return scriptCalls([manager, RUN, name, ...passed], scripts);
  });
}

/**
 * The scripts that the tasks of `run-s` / `run-p` / `npm-run-all` run (`"gen -- -it"`), with
 * the placeholders of a task filled by the runner's arguments after its `--`.
 */
function taskRunnerCalls(words: readonly string[], scripts: CallableScripts): ScriptCall[] {
  const { own, args } = runnerArguments(words);
  return own
    .filter((word) => !word.startsWith(OPTION_PREFIX))
    .map((task) => task.trim().split(BLANKS_RE))
    .filter(([name]) => name !== undefined && scripts.own.has(name))
    .flatMap(([name, ...passed]) => call(name as string, filledPlaceholders(passed, args), false));
}

/**
 * Whether a command (its word values) runs scripts by name: a package manager, a runner of the
 * workspace's scripts (`turbo`, `nx`, `lerna`) or of the manifest's (`run-s`).
 */
export function runsScriptsByName(values: readonly string[]): boolean {
  const program = launchedWords(values)[0] ?? "";
  const name = baseNameOf(program);
  return (
    MANAGERS.has(name) ||
    WORKSPACE_RUNNERS.has(name) ||
    TASK_RUNNERS.has(name) ||
    CONCURRENT_RUNNERS.has(name)
  );
}

/** The scripts that a command (its word values) runs, with the words it passes on. */
export function scriptCalls(values: readonly string[], scripts: CallableScripts): ScriptCall[] {
  const [program, ...words] = launchedWords(values);
  const name = baseNameOf(program ?? "");
  if (name === "yarn" && (words[0] === "workspace" || words[0] === "workspaces")) {
    return yarnWorkspaceCall(words, scripts);
  }
  const invocation = MANAGERS.has(name) ? readManagerInvocation(values) : undefined;
  if (invocation !== undefined) {
    return managerCall(invocation, scripts);
  }
  if (name === "turbo" || name === "lerna") {
    return runnerCall(words, scripts, name === "lerna");
  }
  if (name === "nx") {
    return nxCall(words, scripts);
  }
  if (CONCURRENT_RUNNERS.has(name)) {
    return concurrentCalls(words, scripts);
  }
  return TASK_RUNNERS.has(name) ? taskRunnerCalls(words, scripts) : [];
}
