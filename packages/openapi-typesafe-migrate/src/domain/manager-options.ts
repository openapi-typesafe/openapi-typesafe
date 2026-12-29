import { END_OF_OPTIONS } from "./runner-rules.js";

/**
 * The options of the programs that run package.json scripts (manager-invocations.ts): which take
 * a value, and which move the call to another folder or package.
 */

const OPTION_PREFIX = "-";
const LONG_PREFIX = "--";
const OPTION_VALUE = "=";
const SHORT_LENGTH = 2;
const NPM = "npm";
const NODE = "node";
/** npm's short form of `--workspaces`. */
const NPM_ALL_WORKSPACES = "-ws";

/** An option of the manager, with its value where it takes one. */
export interface ManagerOption {
  readonly name: string;
  readonly value?: string | undefined;
}

/** One manager's options: those with a value, and those whose effect the reader knows. */
export interface ManagerOptions {
  readonly valued: ReadonlySet<string>;
  /** Options that change nothing of where the script runs (`--silent`, `--if-present`). */
  readonly neutral: ReadonlySet<string>;
  readonly workspace: ReadonlySet<string>;
  /** Those of `workspace` whose value selects the packages (package-filters.ts). */
  readonly filter: ReadonlySet<string>;
  readonly root: ReadonlySet<string>;
  readonly named: ReadonlySet<string>;
}

const set = (...words: string[]): ReadonlySet<string> => new Set(words);
const OUTPUT = ["-s", "--silent", "--if-present", "--loglevel", "--color", "--no-color"];
const NO_OPTIONS = {
  valued: set(),
  neutral: set(),
  workspace: set(),
  filter: set(),
  root: set(),
  named: set(),
};
export const MANAGER_OPTIONS: ReadonlyMap<string, ManagerOptions> = new Map([
  [NODE, NO_OPTIONS],
  [
    "npm",
    {
      valued: set("-C", "--prefix", "-w", "--workspace", "--loglevel", "--script-shell"),
      neutral: set(...OUTPUT, "-q", "--quiet", "-d", "--verbose", "--foreground-scripts"),
      workspace: set("--workspaces", "--include-workspace-root"),
      filter: set(),
      root: set(),
      named: set("-w", "--workspace"),
    },
  ],
  [
    "pnpm",
    {
      valued: set("-C", "--dir", "--filter", "-F", "--filter-prod", "--reporter", "--loglevel"),
      neutral: set(...OUTPUT, "--reporter", "--stream", "--aggregate-output", "--shell-mode"),
      workspace: set("-r", "--recursive", "--filter", "-F", "--filter-prod"),
      filter: set("--filter", "-F", "--filter-prod"),
      root: set("-w", "--workspace-root"),
      named: set(),
    },
  ],
  [
    "yarn",
    {
      valued: set("--cwd"),
      neutral: set(...OUTPUT, "-B", "--binaries-only", "--inspect", "--verbose"),
      workspace: set(),
      filter: set(),
      root: set("-T", "--top-level"),
      named: set(),
    },
  ],
  [
    "bun",
    {
      valued: set("--cwd", "--filter", "-F", "--elide-lines", "--shell"),
      neutral: set(...OUTPUT, "--bun", "-b", "--elide-lines", "--shell"),
      workspace: set("--filter", "-F"),
      filter: set("--filter", "-F"),
      root: set(),
      named: set(),
    },
  ],
]);

/** One option word, and the next if it takes it as its value: the option and the words used. */
function readOption(manager: string, word: string, next: string | undefined) {
  const { valued } = MANAGER_OPTIONS.get(manager) as ManagerOptions;
  const equals = word.indexOf(OPTION_VALUE);
  if (word.startsWith(LONG_PREFIX) && equals > 0) {
    return { option: { name: word.slice(0, equals), value: word.slice(equals + 1) }, used: 1 };
  }
  if (manager === NPM && word === NPM_ALL_WORKSPACES) {
    return { option: { name: "--workspaces" }, used: 1 };
  }
  const short = word.slice(0, SHORT_LENGTH);
  if (!word.startsWith(LONG_PREFIX) && word.length > SHORT_LENGTH && valued.has(short)) {
    return { option: { name: short, value: word.slice(SHORT_LENGTH) }, used: 1 };
  }
  return valued.has(word)
    ? { option: { name: word, value: next }, used: 2 }
    : { option: { name: word }, used: 1 };
}

/**
 * The words of a call from `from` split into options and operands, up to `stop` operands or
 * `--`, with the index of each operand and of the first word not read.
 */
export function splitWords(manager: string, words: readonly string[], from: number, stop: number) {
  const options: ManagerOption[] = [];
  const operands: number[] = [];
  let at = from;
  while (at < words.length && operands.length < stop) {
    const word = words[at] as string;
    if (word === END_OF_OPTIONS) {
      break;
    }
    if (word.startsWith(OPTION_PREFIX)) {
      const { option, used } = readOption(manager, word, words[at + 1]);
      options.push(option);
      at += used;
    } else {
      operands.push(at);
      at += 1;
    }
  }
  return { options, operands, rest: at };
}

/** Whether an option of a manager takes the next word as its value (`--prefix web`). */
export const takesOptionValue = (manager: string, option: string): boolean =>
  MANAGER_OPTIONS.get(manager)?.valued.has(option) === true;
