import { baseNameOf, launchedCommand } from "./launched-words.js";
import { END_OF_OPTIONS, type RunnerRules } from "./runner-rules.js";

/**
 * How npm, pnpm, yarn and bun read the words of one call (ADR-048, twenty-first review). npm
 * reads its options anywhere before `--` (`npm run g --prefix web -- -it`); pnpm, yarn and bun
 * read them before the script name and pass the rest on. An option may be written `--dir web`,
 * `--dir=web` or `-Cweb`, and npm reads `-ws` as `--workspaces`. The launchers and assignments
 * before the call set more (`env -C web`, `NPM_CONFIG_PREFIX=web`; launched-words.ts).
 *
 * The reader proves where a call runs instead of listing what moves it: a call runs the script
 * of its own folder's manifest only where every option is one the reader knows leaves the place
 * alone, and nothing sets the manager's config. Any other option or setting leaves the place
 * unknown, so the caller gets a step instead of a rename.
 */

/** Where a call runs, from the folder it starts in. */
export type CallPlace =
  | { readonly kind: "here" }
  | { readonly kind: "folder"; readonly path: string }
  | { readonly kind: "unknown" };

/** Which packages a call runs the script of. */
export type CallScope =
  /** The manifest of its folder. */
  | { readonly kind: "own" }
  /** The workspace root's (`pnpm -w`, `yarn -T`). */
  | { readonly kind: "root" }
  /** Any or all packages (`pnpm -r`, `--filter`, `npm --workspaces`). */
  | { readonly kind: "workspace" }
  /** The workspaces npm's `-w` names, by folder or package name, from the workspace root. */
  | { readonly kind: "named"; readonly names: readonly string[] };

/** An option of the manager, with its value where it takes one. */
interface ManagerOption {
  readonly name: string;
  readonly value?: string | undefined;
}

/** One call of a package manager, as the manager reads it. */
export interface ManagerInvocation {
  readonly manager: string;
  /** Its command (`run`, `test`, a script name), or undefined for none. */
  readonly command: string | undefined;
  /** For `run`: the script name; else the command. */
  readonly name: string | undefined;
  readonly isRun: boolean;
  /** The words it passes on to the script. */
  readonly passed: readonly string[];
  /**
   * Where each passed word is in the values the call was read from; an index past them is a
   * word a launcher appends (`xargs npm run gen`).
   */
  readonly passedAt: readonly number[];
  /** Where the manager's own word is in those values. */
  readonly programAt: number;
  readonly place: CallPlace;
  readonly scope: CallScope;
}

const MANAGERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUN_SUBCOMMANDS: ReadonlySet<string> = new Set(["run", "run-script", "rum", "urn"]);
const OPTION_PREFIX = "-";
const LONG_PREFIX = "--";
const OPTION_VALUE = "=";
const SHORT_LENGTH = 2;
const NPM = "npm";
/** npm's short form of `--workspaces`. */
const NPM_ALL_WORKSPACES = "-ws";
/** A variable that sets a package manager's config (`npm_config_prefix`, `NPM_CONFIG_DIR`). */
const MANAGER_SETTING_RE = /^npm_config_/i;
/** The options that name the folder a manager runs in, for each manager. */
const FOLDER_OPTIONS: ReadonlySet<string> = new Set(["-C", "--dir", "--cwd", "--prefix"]);

/** One manager's options: those with a value, and those whose effect the reader knows. */
interface ManagerOptions {
  readonly valued: ReadonlySet<string>;
  /** Options that change nothing of where the script runs (`--silent`, `--if-present`). */
  readonly neutral: ReadonlySet<string>;
  readonly workspace: ReadonlySet<string>;
  readonly root: ReadonlySet<string>;
  readonly named: ReadonlySet<string>;
}

const set = (...words: string[]): ReadonlySet<string> => new Set(words);
const OUTPUT = ["-s", "--silent", "--if-present", "--loglevel", "--color", "--no-color"];
const OPTIONS: ReadonlyMap<string, ManagerOptions> = new Map([
  [
    "npm",
    {
      valued: set("-C", "--prefix", "-w", "--workspace", "--loglevel", "--script-shell"),
      neutral: set(...OUTPUT, "-q", "--quiet", "-d", "--verbose", "--foreground-scripts"),
      workspace: set("--workspaces", "--include-workspace-root"),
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
      root: set(),
      named: set(),
    },
  ],
]);

/** One option word, and the next if it takes it as its value: the option and the words used. */
function readOption(manager: string, word: string, next: string | undefined) {
  const { valued } = OPTIONS.get(manager) as ManagerOptions;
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
function splitWords(manager: string, words: readonly string[], from: number, stop: number) {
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

/** The indexes from `at` to the end of `words`. */
const indexesFrom = (words: readonly string[], at: number): number[] =>
  words.slice(at).map((_, offset) => at + offset);

/** A call's words read (below): the indexes of the words it passes on, and its script. */
function readWords(
  words: readonly string[],
  parts: { name: number | undefined; passed: number[] },
) {
  const { name, passed } = parts;
  return {
    name: name === undefined ? undefined : words[name],
    passed: passed.map((at) => words[at] as string),
    passedAt: passed,
  };
}

/** npm: options anywhere before `--`; the words it passes are the other operands, then the rest. */
function npmWords(words: readonly string[]) {
  const { options, operands, rest } = splitWords(NPM, words, 0, Number.POSITIVE_INFINITY);
  const command = operands[0] === undefined ? undefined : words[operands[0]];
  const isRun = command !== undefined && RUN_SUBCOMMANDS.has(command);
  const [name, ...passed] = isRun ? operands.slice(1) : operands;
  // npm drops the first `--` and passes the words after it (npm docs, `npm run-script`).
  const after = indexesFrom(words, words[rest] === END_OF_OPTIONS ? rest + 1 : rest);
  const read = readWords(words, { name, passed: [...passed, ...after] });
  return { options, command, isRun, ...read };
}

/** pnpm, yarn, bun: options before the command and before `run`'s name; the rest is passed. */
function otherWords(manager: string, words: readonly string[]) {
  const first = splitWords(manager, words, 0, 1);
  const commandAt = first.operands[0];
  const command = commandAt === undefined ? undefined : words[commandAt];
  const isRun = command !== undefined && RUN_SUBCOMMANDS.has(command);
  const second = isRun ? splitWords(manager, words, first.rest, 1) : undefined;
  const name = isRun ? second?.operands[0] : commandAt;
  const read = readWords(words, { name, passed: indexesFrom(words, second?.rest ?? first.rest) });
  return { options: [...first.options, ...(second?.options ?? [])], command, isRun, ...read };
}

/** Where a call runs (above): unknown for any option or setting the reader cannot prove. */
function placeOf(manager: string, options: readonly ManagerOption[]): CallPlace {
  const known = OPTIONS.get(manager) as ManagerOptions;
  let place: CallPlace = { kind: "here" };
  for (const { name, value } of options) {
    if (FOLDER_OPTIONS.has(name)) {
      place = value === undefined ? { kind: "unknown" } : { kind: "folder", path: value };
    } else if (!isScopeOption(known, name) && !known.neutral.has(name)) {
      return { kind: "unknown" };
    }
    if (place.kind === "unknown") {
      return place;
    }
  }
  return place;
}

const isScopeOption = (known: ManagerOptions, name: string): boolean =>
  known.workspace.has(name) || known.root.has(name) || known.named.has(name);

/** Which packages a call runs the script of, by its scope options. */
function scopeOf(manager: string, options: readonly ManagerOption[]): CallScope {
  const known = OPTIONS.get(manager) as ManagerOptions;
  const names = options.filter(({ name }) => known.named.has(name)).map(({ value }) => value);
  if (options.some(({ name }) => known.workspace.has(name))) {
    return { kind: "workspace" };
  }
  if (names.length > 0) {
    const isKnown = names.every((name) => name !== undefined);
    return isKnown ? { kind: "named", names: names as string[] } : { kind: "workspace" };
  }
  return options.some(({ name }) => known.root.has(name)) ? { kind: "root" } : { kind: "own" };
}

/** The manager a command (its word values) runs, through its launchers, or undefined. */
export function readManagerInvocation(values: readonly string[]): ManagerInvocation | undefined {
  const launched = launchedCommand(values);
  const [program = "", ...words] = launched.words;
  const manager = baseNameOf(program);
  if (!MANAGERS.has(manager)) {
    return undefined;
  }
  const { passedAt, ...read } = manager === NPM ? npmWords(words) : otherWords(manager, words);
  // The launched words are the last of the values, after the program.
  const first = values.length - launched.words.length + 1 + (launched.isFromInput ? 1 : 0);
  const isSet = launched.settings.some((name) => MANAGER_SETTING_RE.test(name));
  const isMoved = launched.isRelocated || isSet;
  const place: CallPlace = isMoved ? { kind: "unknown" } : placeOf(manager, read.options);
  const scope = scopeOf(manager, read.options);
  const passed = { passedAt: passedAt.map((at) => first + at), programAt: first - 1 };
  return { manager, ...read, ...passed, place, scope };
}

/** Whether an option of a manager takes the next word as its value (`--prefix web`). */
export const takesOptionValue = (manager: string, option: string): boolean =>
  OPTIONS.get(manager)?.valued.has(option) === true;

/** The rule each manager reads the words after a script's name by (runner-rules.ts). */
const WORD_RULES: ReadonlyMap<string, RunnerRules> = new Map([
  [NPM, ["npm"]],
  ["pnpm", []],
  ["yarn", ["maybe-end"]],
  ["bun", ["maybe-end"]],
]);

/**
 * The rules by which a call passes on a word that stands at `at` of its values, or, past them,
 * one appended to it; undefined where it passes none on. After the call's own `--` every
 * manager passes the words as they are.
 */
export function passingRules(
  { manager, name, programAt }: ManagerInvocation,
  values: readonly string[],
  at = values.length,
): RunnerRules | undefined {
  const end = values.indexOf(END_OF_OPTIONS, programAt + 1);
  const isAfterEnd = end !== -1 && end < at;
  return name === undefined ? undefined : isAfterEnd ? [] : WORD_RULES.get(manager);
}

/** Where a command runs a package manager (above); here for a command that runs none. */
export const managerPlace = (values: readonly string[]): CallPlace =>
  readManagerInvocation(values)?.place ?? { kind: "here" };
