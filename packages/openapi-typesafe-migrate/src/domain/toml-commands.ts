import { BLANK_OR_BREAK_RE, readToml, type TomlEntry } from "./toml-reader.js";

/**
 * The strings of a TOML text that a task runner gives a shell (docs/architecture/
 * migrate-call-graph.md, "Generators started by programs"): the key `run` of a table, each entry
 * of a table of tasks (`[tasks]`, `[tool.pixi.tasks]`), and the command key of a task in it. A
 * list there holds one command per item.
 */

const RUN_KEY = "run";
const TASKS_KEY = "tasks";
/** The keys of a task that hold its command: `cmd` (pixi, poe), `shell` (poe). */
const TASK_COMMAND_KEYS: ReadonlySet<string> = new Set([RUN_KEY, "cmd", "shell"]);
/** The key beside `run` that names the program which gets the text (mise). */
const SHELL_KEY = "shell";
/**
 * Whether a task runner gives a string to a shell, by its keys (above). An item of one word is a
 * word of a command (`cmd = ["npx", "openapi-typescript"]`) or the name of a task.
 */
function isCommand({ keys, isItem, value }: TomlEntry): boolean {
  if (isItem && !BLANK_OR_BREAK_RE.test(value.trim())) {
    return false;
  }
  const [last, parent, outer] = keys.toReversed();
  const isInTask = outer === TASKS_KEY && TASK_COMMAND_KEYS.has(last ?? "");
  return last === RUN_KEY || parent === TASKS_KEY || isInTask;
}

/** A string of a TOML text that a shell runs. */
export interface TomlCommand {
  readonly value: string;
  /** The task that it is the command of. */
  readonly task: string | undefined;
  /** Where its opening quote is. */
  readonly start: number;
  /** The `shell` beside its `run`: the program that gets the text. */
  readonly shell: string | undefined;
}

/** The strings of a TOML text that a task runner gives a shell (above), in order. */
export function tomlCommands(text: string): TomlCommand[] {
  const { entries } = readToml(text);
  const shells = new Map(
    entries
      .filter(({ keys }) => keys.at(-1) === SHELL_KEY)
      .map(({ table, value }) => [table, value]),
  );
  return entries.filter(isCommand).map(({ keys, table, value, start }) => {
    const shell = keys.at(-1) === RUN_KEY ? shells.get(table) : undefined;
    return { value, start, shell, task: keys[keys.lastIndexOf(TASKS_KEY) + 1] };
  });
}
