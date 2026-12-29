import { END_OF_OPTIONS } from "./runner-rules.js";

/** The words of the task runners of a workspace: their options, and how nx reads a call. */

/** Options of `yarn workspaces foreach`, `turbo`, `nx` and `lerna` whose value is the next word. */
export const RUNNER_VALUE_OPTIONS: ReadonlySet<string> = new Set([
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
const TARGET_SEPARATOR = ":";
const LIST_SEPARATOR = ",";

/**
 * The targets an nx command runs, and the words it passes to each: `nx run <project>:<target>`,
 * `nx run-many -t <targets>`, `nx <target> <project>`.
 */
export function nxTargets(words: readonly string[]) {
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
  return { names, passed: nxPassed(command, rest) };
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
