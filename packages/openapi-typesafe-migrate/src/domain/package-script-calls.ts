import { PACKAGE_MANAGER_OPTIONS } from "./command-launchers.js";

/**
 * The package.json scripts that a command runs, with the words it passes on to each: the package
 * manager appends them to the script's command (npm docs, `npm run-script`; pnpm, yarn, bun,
 * turbo, nx and lerna do the same). A call in the same package (`npm run gen -- -it`, `pnpm gen
 * -it`, `run-s "gen -- -it"`) names a script of its own manifest; a call across a workspace
 * (`pnpm -r gen`, `pnpm --filter a gen`, `yarn workspace a gen`, `yarn workspaces foreach run
 * gen`, `npm run gen --workspaces`, `turbo run gen`, `nx run a:gen`, `lerna run gen`) names a
 * script of any package of the project.
 */

/** A script that a command runs, the words it passes on, and whether it is another package's. */
export interface ScriptCall {
  readonly name: string;
  readonly passed: readonly string[];
  readonly isWorkspace: boolean;
}

/** The script names a command may call: its own package's, and those of the workspace. */
export interface CallableScripts {
  readonly own: ReadonlySet<string>;
  readonly workspace: ReadonlySet<string>;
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
/** pnpm options that run a script in other packages of the workspace. */
const PNPM_WORKSPACE_OPTIONS: ReadonlySet<string> = new Set([
  "-r",
  "--recursive",
  "--filter",
  "-F",
]);
/** npm options that run a script in the packages of the workspace (`--workspace=a`, `-w a`). */
const NPM_WORKSPACE_RE = /^(?:--workspaces?(?:=.*)?|-w|--include-workspace-root)$/;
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
const PATH_SEPARATOR = "/";
const TARGET_SEPARATOR = ":";
const LIST_SEPARATOR = ",";
const BLANKS_RE = /\s+/;
/** An assignment before the program: `NODE_ENV=ci npm run gen`. */
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;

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

/** The script that `<manager> [run] <name>` runs, of the package or the workspace. */
function managerCall(manager: string, words: readonly string[], scripts: CallableScripts) {
  const { options, rest } = afterOptions(words);
  const [command, ...after] = rest;
  const isPnpmWorkspace = manager === "pnpm" && options.some((o) => PNPM_WORKSPACE_OPTIONS.has(o));
  const isWorkspace =
    isPnpmWorkspace || (manager === "npm" && words.some((w) => NPM_WORKSPACE_RE.test(w)));
  const names = isWorkspace ? scripts.workspace : scripts.own;
  if (command === undefined) {
    return [];
  }
  if (RUN_SUBCOMMANDS.has(command)) {
    const [name, ...passed] = afterOptions(after).rest;
    return name !== undefined && names.has(name) ? call(name, passed, isWorkspace) : [];
  }
  const own = manager === "npm" ? NPM_SCRIPT_COMMANDS.get(command) : command;
  return own !== undefined && names.has(own) ? call(own, after, isWorkspace) : [];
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
  return called
    .filter((name) => scripts.workspace.has(name))
    .flatMap((name) => call(name, passed, true));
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
  // nx passes on to the target only the words after `--`; the others are its own options.
  const passed = words.includes(END_OF_OPTIONS) ? afterEnd(words) : [];
  return names
    .filter((name) => scripts.workspace.has(name))
    .flatMap((name) => call(name, passed, true));
}

/** The scripts that the tasks of `run-s` / `run-p` / `npm-run-all` run (`"gen -- -it"`). */
const taskRunnerCalls = (words: readonly string[], scripts: CallableScripts): ScriptCall[] =>
  words
    .filter((word) => !word.startsWith(OPTION_PREFIX))
    .map((task) => task.trim().split(BLANKS_RE))
    .filter(([name]) => name !== undefined && scripts.own.has(name))
    .flatMap(([name, ...passed]) => call(name as string, passed, false));

/** The scripts that a command (its word values) runs, with the words it passes on. */
export function scriptCalls(values: readonly string[], scripts: CallableScripts): ScriptCall[] {
  const start = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  const [program, ...words] = start < 0 ? [] : values.slice(start);
  const name = program?.split(PATH_SEPARATOR).at(-1) ?? "";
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
