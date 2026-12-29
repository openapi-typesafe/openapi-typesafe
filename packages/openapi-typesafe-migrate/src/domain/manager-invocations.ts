import { baseNameOf, launchedCommand } from "./launched-words.js";
import {
  MANAGER_OPTIONS,
  type ManagerOption,
  type ManagerOptions,
  splitWords,
} from "./manager-options.js";
import { plainPackageNames } from "./package-filters.js";
import { END_OF_OPTIONS, type RunnerRules } from "./runner-rules.js";
import { parameterFormOf } from "./shell-lexer/parameter-forms.js";

/**
 * How npm, pnpm, yarn, bun and `node --run` read the words of one call (ADR-048). npm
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
  /** Any or all packages (`pnpm -r`, a filter by a pattern, `npm --workspaces`). */
  | { readonly kind: "workspace" }
  /** The packages it names. */
  | { readonly kind: "named"; readonly named: NamedWorkspaces };

/** The packages a call names: by a filter (`pnpm --filter web`), or by npm's `-w`. */
export interface NamedWorkspaces {
  readonly names: readonly string[];
  /** Whether a name may be a folder from the workspace root (npm's `-w packages/web`). */
  readonly mayBeFolder: boolean;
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

export const MANAGERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUN_SUBCOMMANDS: ReadonlySet<string> = new Set(["run", "run-script", "rum", "urn"]);
const OPTION_PREFIX = "-";
const NPM = "npm";
const NODE = "node";
const RUN = "run";
/** node's option that runs a script of the nearest package.json (`node --run gen -- -it`). */
const NODE_RUN = "--run";
/** A variable that sets a package manager's config (`npm_config_prefix`, `NPM_CONFIG_DIR`). */
const MANAGER_SETTING_RE = /^npm_config_/i;
/** The options that name the folder a manager runs in, for each manager. */
const FOLDER_OPTIONS: ReadonlySet<string> = new Set(["-C", "--dir", "--cwd", "--prefix"]);

/** The indexes from `at` to the end of `words`. */
const indexesFrom = (words: readonly string[], at: number): number[] =>
  words.slice(at).map((_, offset) => at + offset);

/**
 * The word at `at` where it gives the words of its body's callers from some place on: as the
 * command or the script's name (`npm "$@"`, `pnpm run "$@"`), it holds the passed words too.
 */
function allWordsAt(words: readonly string[], at: number | undefined): number[] {
  const form = parameterFormOf((at === undefined ? undefined : words[at]) ?? "");
  const isMany =
    (form.kind === "positional" && form.slot.kind === "from") ||
    (form.kind === "open-positional" && form.isWhole === true);
  return at !== undefined && isMany ? [at] : [];
}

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
  const isNamed = command !== undefined && RUN_SUBCOMMANDS.has(command);
  const [name, ...passed] = isNamed ? operands.slice(1) : operands;
  // npm drops the first `--` and passes the words after it (npm docs, `npm run-script`).
  const after = indexesFrom(words, words[rest] === END_OF_OPTIONS ? rest + 1 : rest);
  const held = allWordsAt(words, name);
  const read = readWords(words, { name, passed: [...held, ...passed, ...after] });
  return { options, command, isRun: isNamed || held.length > 0, ...read };
}

/** pnpm, yarn, bun: options before the command and before `run`'s name; the rest is passed. */
function otherWords(manager: string, words: readonly string[]) {
  const first = splitWords(manager, words, 0, 1);
  const [commandAt] = first.operands;
  const command = commandAt === undefined ? undefined : words[commandAt];
  const isNamed = command !== undefined && RUN_SUBCOMMANDS.has(command);
  const second = isNamed ? splitWords(manager, words, first.rest, 1) : undefined;
  const name = isNamed ? second?.operands[0] : commandAt;
  const held = allWordsAt(words, name);
  const after = indexesFrom(words, second?.rest ?? first.rest);
  const read = readWords(words, { name, passed: [...held, ...after] });
  const options = [...first.options, ...(second?.options ?? [])];
  return { options, command, isRun: isNamed || held.length > 0, ...read };
}

/** node: a script only by `--run` among its own options, and only the words after `--`. */
function nodeWords(words: readonly string[]) {
  const at = words.findIndex((word) => word === NODE_RUN || !word.startsWith(OPTION_PREFIX));
  if (words[at] !== NODE_RUN) {
    return undefined;
  }
  const end = words.indexOf(END_OF_OPTIONS, at);
  const passed = end === -1 ? [] : indexesFrom(words, end + 1);
  const name = at + 1 < words.length ? at + 1 : undefined;
  return { options: [], command: RUN, isRun: true, ...readWords(words, { name, passed }) };
}

/** The words of a call by its manager, or undefined for a program that runs no script. */
function managerWords(manager: string, words: readonly string[]) {
  if (manager === NODE) {
    return nodeWords(words);
  }
  if (!MANAGERS.has(manager)) {
    return undefined;
  }
  return manager === NPM ? npmWords(words) : otherWords(manager, words);
}

/** Where a call runs (above): unknown for any option or setting the reader cannot prove. */
function placeOf(manager: string, options: readonly ManagerOption[]): CallPlace {
  const known = MANAGER_OPTIONS.get(manager) as ManagerOptions;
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

/** The values of the options of a call in `names`, undefined for one with no value. */
const valuesOf = (options: readonly ManagerOption[], names: ReadonlySet<string>) =>
  options.filter(({ name }) => names.has(name)).map(({ value }) => value);

/** Which packages a call runs the script of, by its scope options. */
function scopeOf(manager: string, options: readonly ManagerOption[]): CallScope {
  const known = MANAGER_OPTIONS.get(manager) as ManagerOptions;
  const isRoot = options.some(({ name }) => known.root.has(name));
  if (options.some(({ name }) => known.workspace.has(name))) {
    const names = isRoot ? undefined : plainPackageNames(valuesOf(options, known.filter));
    return names === undefined
      ? { kind: "workspace" }
      : { kind: "named", named: { names, mayBeFolder: false } };
  }
  const names = valuesOf(options, known.named);
  if (names.length > 0) {
    const written = names.filter((name) => name !== undefined);
    return written.length < names.length
      ? { kind: "workspace" }
      : { kind: "named", named: { names: written, mayBeFolder: true } };
  }
  return isRoot ? { kind: "root" } : { kind: "own" };
}

/** The manager a command (its word values) runs, through its launchers, or undefined. */
export function readManagerInvocation(values: readonly string[]): ManagerInvocation | undefined {
  const launched = launchedCommand(values);
  const [program = "", ...words] = launched.words;
  const manager = baseNameOf(program);
  const own = managerWords(manager, words);
  if (own === undefined) {
    return undefined;
  }
  const { passedAt, ...read } = own;
  // The launched words are the last of the values, after the program.
  const first = values.length - launched.words.length + 1 + (launched.isFromInput ? 1 : 0);
  const isSet = launched.settings.some((name) => MANAGER_SETTING_RE.test(name));
  const isMoved = launched.isRelocated || isSet;
  const place: CallPlace = isMoved ? { kind: "unknown" } : placeOf(manager, read.options);
  const scope = scopeOf(manager, read.options);
  const passed = { passedAt: passedAt.map((at) => first + at), programAt: first - 1 };
  return { manager, ...read, ...passed, place, scope };
}

/** The rule each manager reads the words after a script's name by (runner-rules.ts). */
const WORD_RULES: ReadonlyMap<string, RunnerRules> = new Map([
  [NPM, ["npm"]],
  ["pnpm", []],
  ["yarn", ["maybe-end"]],
  ["bun", ["maybe-end"]],
  [NODE, ["after-end"]],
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
