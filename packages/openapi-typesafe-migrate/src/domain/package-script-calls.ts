import { PACKAGE_MANAGER_OPTIONS } from "./command-launchers.js";
import { baseNameOf, launchedWords } from "./launched-words.js";
import { npmWorkspaceValues } from "./npm-workspace-options.js";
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

const RUN_SUBCOMMANDS: ReadonlySet<string> = new Set(["run", "run-script", "rum", "urn"]);
/** The npm commands that run the script of their own name (`npm t` runs `test`). */
const NPM_SCRIPT_COMMANDS: ReadonlyMap<string, string> = new Map([
  ["start", "start"],
  ["stop", "stop"],
  ["restart", "restart"],
  ["test", "test"],
  ["t", "test"],
  ["tst", "test"],
]);
const MANAGERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);
const TASK_RUNNERS: ReadonlySet<string> = new Set(["run-s", "run-p", "npm-run-all"]);
const WORKSPACE_RUNNERS: ReadonlySet<string> = new Set(["turbo", "nx", "lerna"]);
/** pnpm and bun options that run a script in other packages of the workspace. */
const FILTER_OPTIONS: ReadonlySet<string> = new Set(["-r", "--recursive", "--filter", "-F"]);
/** npm options that run a script in the packages of the workspace (`--workspace=a`, `-w a`). */
const NPM_WORKSPACE_RE = /^(?:--workspaces?(?:=.*)?|-w|--include-workspace-root)$/;
/** npm options whose value is the next word (`-w a`). */
const NPM_VALUE_OPTIONS: ReadonlySet<string> = new Set([...PACKAGE_MANAGER_OPTIONS, "-w"]);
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
  words.filter((word) => word !== END_OF_OPTIONS && !NPM_WORKSPACE_RE.test(word));

/** The words after `--`, or all of them when there is none. */
const afterEnd = (words: readonly string[]): readonly string[] =>
  words.includes(END_OF_OPTIONS) ? words.slice(words.indexOf(END_OF_OPTIONS) + 1) : words;

const call = (name: string, passed: readonly string[], isWorkspace: boolean): ScriptCall[] => [
  { name, passed: passedOn(passed), isWorkspace },
];

/**
 * The words before `--` that are not options of the program nor the values of its value options,
 * then every word after `--`: what npm passes on (checked with npm 11: `npm run gen -w a x -it`
 * gives the script `x`; `npm run gen -- -it` gives `-it`).
 */
function positionalWords(words: readonly string[], valueOptions: ReadonlySet<string>): string[] {
  const kept: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] as string;
    if (word === END_OF_OPTIONS) {
      return [...kept, ...words.slice(at + 1)];
    }
    if (word.startsWith(OPTION_PREFIX)) {
      at += valueOptions.has(word) ? 1 : 0;
    } else {
      kept.push(word);
    }
  }
  return kept;
}

/** The words a manager passes on: npm reads all options itself, pnpm, yarn and bun pass all. */
const managerPassed = (manager: string, words: readonly string[]): readonly string[] =>
  manager === "npm" ? positionalWords(words, NPM_VALUE_OPTIONS) : words;

/** Whether a manager's options run the script in other packages (`pnpm -r`, `bun --filter`). */
const isWorkspaceCall = (manager: string, options: readonly string[]): boolean =>
  manager === "npm"
    ? options.some((option) => NPM_WORKSPACE_RE.test(option))
    : (manager === "pnpm" || manager === "bun") && options.some((o) => FILTER_OPTIONS.has(o));

/** The script that `<manager> [run] <name>` runs, of the package or the workspace. */
function managerCall(manager: string, words: readonly string[], scripts: CallableScripts) {
  const valueOptions = manager === "npm" ? NPM_VALUE_OPTIONS : PACKAGE_MANAGER_OPTIONS;
  const { options, rest } = afterOptions(words, valueOptions);
  const [command, ...after] = rest;
  if (command === undefined) {
    return [];
  }
  const isRun = RUN_SUBCOMMANDS.has(command);
  const named = isRun
    ? afterOptions(after, valueOptions)
    : { options: [], rest: [command, ...after] };
  const [first = "", ...passed] = named.rest;
  const isWorkspace = isWorkspaceCall(manager, [...options, ...named.options, ...passed]);
  const name = isRun || manager !== "npm" ? first : NPM_SCRIPT_COMMANDS.get(first);
  const names = isWorkspace ? scripts.workspace : scripts.own;
  if (name === undefined || !names.has(name)) {
    return [];
  }
  const folders = manager === "npm" ? npmWorkspaceValues(words) : undefined;
  const found = call(name, managerPassed(manager, passed), isWorkspace);
  return folders === undefined ? found : found.map((one) => ({ ...one, folders }));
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

/** The scripts that the tasks of `run-s` / `run-p` / `npm-run-all` run (`"gen -- -it"`). */
const taskRunnerCalls = (words: readonly string[], scripts: CallableScripts): ScriptCall[] =>
  words
    .filter((word) => !word.startsWith(OPTION_PREFIX))
    .map((task) => task.trim().split(BLANKS_RE))
    .filter(([name]) => name !== undefined && scripts.own.has(name))
    .flatMap(([name, ...passed]) => call(name as string, passed, false));

/**
 * Whether a command (its word values) runs a package manager that runs scripts by name
 * (`pnpm x`, `NODE_ENV=ci ./bin/yarn x`).
 */
export function runsPackageManager(values: readonly string[]): boolean {
  const program = launchedWords(values)[0] ?? "";
  return MANAGERS.has(baseNameOf(program));
}

/**
 * Whether a command (its word values) runs scripts by name: a package manager, a runner of the
 * workspace's scripts (`turbo`, `nx`, `lerna`) or of the manifest's (`run-s`).
 */
export function runsScriptsByName(values: readonly string[]): boolean {
  const program = launchedWords(values)[0] ?? "";
  const name = baseNameOf(program);
  return MANAGERS.has(name) || WORKSPACE_RUNNERS.has(name) || TASK_RUNNERS.has(name);
}

/** The scripts that a command (its word values) runs, with the words it passes on. */
export function scriptCalls(values: readonly string[], scripts: CallableScripts): ScriptCall[] {
  const [program, ...words] = launchedWords(values);
  const name = baseNameOf(program ?? "");
  if (name === "yarn" && (words[0] === "workspace" || words[0] === "workspaces")) {
    return yarnWorkspaceCall(words, scripts);
  }
  if (MANAGERS.has(name)) {
    return managerCall(name, words, scripts);
  }
  if (name === "turbo" || name === "lerna") {
    return runnerCall(words, scripts, name === "lerna");
  }
  if (name === "nx") {
    return nxCall(words, scripts);
  }
  return TASK_RUNNERS.has(name) ? taskRunnerCalls(words, scripts) : [];
}
