import { PACKAGE_MANAGER_OPTIONS } from "./command-launchers.js";

/**
 * The package.json scripts that a command runs, with the words it passes on to each: the package
 * manager appends them to the script's command (npm docs, `npm run-script`; pnpm, yarn and bun
 * do the same). `npm run gen -- -it`, `npm test -it`, `pnpm gen -it`, `yarn run gen -it`,
 * `bun run gen -it`, and the tasks of `run-s`, `run-p` and `npm-run-all` (`"gen -- -it"`).
 */

/** A script that a command runs, and the words it passes on to it. */
export interface ScriptCall {
  readonly name: string;
  readonly passed: readonly string[];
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
/** Managers whose bare `<manager> <name>` runs the script `<name>` when there is one. */
const BARE_SCRIPT_MANAGERS: ReadonlySet<string> = new Set(["pnpm", "yarn", "bun"]);
const MANAGERS: ReadonlySet<string> = new Set(["npm", ...BARE_SCRIPT_MANAGERS]);
const TASK_RUNNERS: ReadonlySet<string> = new Set(["run-s", "run-p", "npm-run-all"]);
const OPTION_PREFIX = "-";
const END_OF_OPTIONS = "--";
const PATH_SEPARATOR = "/";
const BLANKS_RE = /\s+/;
/** An assignment before the program: `NODE_ENV=ci npm run gen`. */
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;

/** The words from the first that is no option of the manager (`--filter x`, `-s`). */
function afterOptions(words: readonly string[]): readonly string[] {
  let at = 0;
  while (at < words.length && (words[at] as string).startsWith(OPTION_PREFIX)) {
    at += PACKAGE_MANAGER_OPTIONS.has(words[at] as string) ? 2 : 1;
  }
  return words.slice(at);
}

/** The words a call passes on, without the `--` that ends the manager's own options. */
const passedOn = (words: readonly string[]): string[] =>
  words.filter((word) => word !== END_OF_OPTIONS);

/** The script a package manager command runs, if it names one of `scripts`. */
function managerCall(manager: string, words: readonly string[], scripts: ReadonlySet<string>) {
  const [command, ...rest] = afterOptions(words);
  if (command === undefined) {
    return [];
  }
  if (RUN_SUBCOMMANDS.has(command)) {
    const [name, ...passed] = afterOptions(rest);
    return name !== undefined && scripts.has(name) ? [{ name, passed: passedOn(passed) }] : [];
  }
  const own = manager === "npm" ? NPM_SCRIPT_COMMANDS.get(command) : command;
  const isScript = own !== undefined && scripts.has(own);
  return isScript ? [{ name: own, passed: passedOn(rest) }] : [];
}

/** The scripts that the tasks of `run-s` / `run-p` / `npm-run-all` run (`"gen -- -it"`). */
const runnerCalls = (words: readonly string[], scripts: ReadonlySet<string>): ScriptCall[] =>
  words
    .filter((word) => !word.startsWith(OPTION_PREFIX))
    .map((task) => task.trim().split(BLANKS_RE))
    .filter(([name]) => name !== undefined && scripts.has(name))
    .map(([name, ...passed]) => ({ name: name as string, passed: passedOn(passed) }));

/** The scripts of `scripts` that a command (its word values) runs, with the words it passes. */
export function scriptCalls(values: readonly string[], scripts: ReadonlySet<string>): ScriptCall[] {
  const [program, ...words] = values.slice(values.findIndex((value) => !ASSIGNMENT_RE.test(value)));
  const name = program?.split(PATH_SEPARATOR).at(-1) ?? "";
  if (MANAGERS.has(name)) {
    return managerCall(name, words, scripts);
  }
  return TASK_RUNNERS.has(name) ? runnerCalls(words, scripts) : [];
}
