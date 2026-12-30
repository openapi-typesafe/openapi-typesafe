import { pushTo } from "../domain/list-append.js";
import { FLAG_RENAMES } from "../domain/package-names.js";
import type { ReachedCallee } from "./reached-callees.js";
import type { ScannedCommand } from "./scanned-commands.js";
import { lastSegment } from "./segment-index.js";

/**
 * The old flags that a command of any text gives a callee whose words reach a renamed generator
 * (docs/architecture/migrate-call-graph.md, "Stage 3"). The command calls it where it names it
 * after a program that runs such a callee, or after a word the tool cannot read (`$PM gen -it`,
 * `cmd: gen -it`): what is not known to be another program may be the one.
 */

/** A call with the old flags it gives, and the index of the word that names the callee. */
export interface FlaggedCall {
  readonly callee: ReachedCallee;
  /** The callee as the command writes it (`ci::gen`). */
  readonly word: string;
  readonly flags: readonly string[];
  readonly index: number;
  /**
   * Whether a reading of the call by the graph answers for its flags: the graph knows the program,
   * and reads no value of a module's variable or of a recipe's option.
   */
  readonly isAnswerable: boolean;
}

const VALUE_MARK = "=";
const END_OF_OPTIONS = "--";
const JUST = "just";
const EXEC = "exec";
const RUN = "run";
/** The programs that run a script, and whether they pass on only the words after `--`. */
const SCRIPT_RUNNERS: ReadonlyMap<string, boolean> = new Map([
  ...(["pnpm", "yarn", "bun", "turbo", "nx"] as const).map((one) => [one, false] as const),
  ...(["npm", "node", "run-s", "run-p", "npm-run-all"] as const).map((one) => [one, true] as const),
]);
/** The programs that run a task of a TOML file, with the words after its name. */
const TASK_RUNNERS: ReadonlySet<string> = new Set(["mise", "poe", "pixi"]);
/** What a runner writes between a project or module and the name (`app:gen`, `ci::gen`). */
const QUALIFIERS: ReadonlyMap<string, string> = new Map([
  ["nx", ":"],
  ["turbo", "#"],
  [JUST, "::"],
]);
const WINDOWS_ENDING_RE = /\.(?:cmd|exe)$/;
/** A word the shell, make, cmd or a template fills. */
const EXPANSION_RE = /[$%]|^\{\{$/;
/** The end of a key; a word that ends in `=` starts an assignment (`a=(`), run later. */
const KEY_MARK = ":";

/** What stands before a word of a command. */
interface Before {
  readonly runner: string | undefined;
  readonly hasExpansion: boolean;
  readonly isAssigned: boolean;
  readonly hasKey: boolean;
}

/** The distinct old flags after a word: all of them, and those after the first `--`. */
interface After {
  readonly all: readonly string[];
  readonly passed: readonly string[];
}

/** The old flag a word passes: the flag itself, or `--flag=value`. */
function oldFlagOf(word: string): string | undefined {
  const flag = word.split(VALUE_MARK, 1)[0] ?? "";
  return FLAG_RENAMES.has(flag) ? flag : undefined;
}

/** The old flag that a word gives a name (`f=-it`, `--types=-it`). */
function valueFlagOf(word: string): string | undefined {
  const value = word.slice(word.indexOf(VALUE_MARK) + 1);
  return value !== word && FLAG_RENAMES.has(value) ? value : undefined;
}

const isLongOption = (word: string): boolean =>
  word.startsWith(END_OF_OPTIONS) && word !== END_OF_OPTIONS;

/**
 * Whether a call of just gives a flag where the graph reads none: to a variable of a module
 * (`ci::f=-it`), or to an option of the recipe (`--types=-it`, `--types -it`).
 */
const hasUnreadValue = (words: readonly string[]): boolean =>
  words.some((word, index) =>
    valueFlagOf(word) === undefined
      ? FLAG_RENAMES.has(word) && isLongOption(words[index - 1] ?? "")
      : word.includes("::") || isLongOption(word),
  );

const withFlag = (flags: readonly string[], flag: string | undefined): readonly string[] =>
  flag === undefined || flags.includes(flag) ? flags : [flag, ...flags];

/** What follows each word, read once from the end: a command may name a callee many times. */
function followers(words: readonly string[]): After[] {
  const found: After[] = [];
  let after: After = { all: [], passed: [] };
  for (let index = words.length - 1; index >= 0; index -= 1) {
    const word = words[index] as string;
    found[index] = after;
    after =
      word === END_OF_OPTIONS
        ? { all: after.all, passed: after.all }
        : { ...after, all: withFlag(after.all, oldFlagOf(word)) };
  }
  return found;
}

const isRunner = (program: string): boolean =>
  SCRIPT_RUNNERS.has(program) || TASK_RUNNERS.has(program) || program === JUST;

const programOf = (word: string): string => lastSegment(word).replace(WINDOWS_ENDING_RE, "");

/** The name of a callee in a word, without the project or module before it. */
function nameIn(word: string, runner: string | undefined): string {
  const mark = QUALIFIERS.get(runner ?? "");
  return mark === undefined ? word : word.slice(word.lastIndexOf(mark) + 1).replace(/^:/, "");
}

/** The flags after the name that a command gives the callee, or undefined where it is no call. */
function flagsOf(callee: ReachedCallee, { runner, ...before }: Before, after: After) {
  if (callee.kind === "file") {
    return after.all;
  }
  if (runner === undefined) {
    const isOpen = before.hasExpansion || before.isAssigned || before.hasKey;
    return isOpen || callee.kind === "function" ? after.all : undefined;
  }
  if (callee.kind === "recipe") {
    return runner === JUST ? after.all : undefined;
  }
  if (callee.kind === "task") {
    return TASK_RUNNERS.has(runner) ? after.all : undefined;
  }
  const isPassedAfterDashes = SCRIPT_RUNNERS.get(runner);
  if (callee.kind === "function" || isPassedAfterDashes === undefined) {
    return undefined;
  }
  return isPassedAfterDashes ? after.passed : after.all;
}

/** Whether the graph sees what the call runs and gives (`FlaggedCall.isAnswerable`). */
function isSeen({ kind }: ReachedCallee, before: Before, hasUnread: boolean): boolean {
  // A recipe's header sets a default (`ci a='x': (gen a)`), which the graph reads.
  const isHidden = before.hasExpansion || (before.isAssigned && kind === "script");
  const isOpen = (before.runner === undefined && isHidden) || (kind === "recipe" && hasUnread);
  return kind === "file" || !isOpen;
}

/** What stands before the next word; `kubectl -n $NS exec` is no package manager in a variable. */
function withWord(before: Before | undefined, word: string): Before {
  const program = programOf(word);
  return {
    runner: isRunner(program) ? program : before?.runner,
    hasExpansion: (before?.hasExpansion && word !== EXEC) || EXPANSION_RE.test(word),
    isAssigned: before?.isAssigned || word.endsWith(VALUE_MARK),
    hasKey: before?.hasKey || word.endsWith(KEY_MARK),
  };
}

/** The callees of the plan by the name a text calls them. */
export class CalledNames {
  private readonly byName = new Map<string, ReachedCallee[]>();

  constructor(callees: readonly ReachedCallee[]) {
    for (const callee of callees) {
      pushTo(this.byName, callee.name, callee);
    }
  }

  /** The first open call of each callee with old flags in one command (above). */
  callsIn({ words }: ScannedCommand, isOpen: (call: FlaggedCall) => boolean): FlaggedCall[] {
    const after = followers(words);
    const set = words.flatMap((word) => valueFlagOf(word) ?? []);
    const hasUnread = hasUnreadValue(words);
    const found = new Map<ReachedCallee, FlaggedCall>();
    let before = withWord(undefined, "");
    for (const [index, word] of words.entries()) {
      for (const callee of this.named(word, before.runner)) {
        const given = flagsOf(callee, before, after[index] as After);
        // A value may stand before the recipe: `just f=-it gen`.
        const values = callee.kind === "recipe" && (before.runner ?? JUST) === JUST ? set : [];
        const flags = given === undefined ? [] : [...new Set([...values, ...given])];
        const isAnswerable = isSeen(callee, before, hasUnread);
        const call = { callee, word, index, flags, isAnswerable };
        // The first call of a callee in a command holds the flags of every later one.
        if (flags.length > 0 && !found.has(callee) && isOpen(call)) {
          found.set(callee, call);
        }
      }
      before = withWord(before, word);
      // The words after a program that stands elsewhere (`const args = ["run", "gen", "-it"]`).
      before = index === 0 && word === RUN ? { ...before, hasExpansion: true } : before;
    }
    return [...found.values()];
  }

  /** The callees a word may name: a file by its last segment, any other by its name. */
  private named(word: string, runner: string | undefined): readonly ReachedCallee[] {
    const files = this.byName.get(lastSegment(word)) ?? [];
    const others = this.byName.get(nameIn(word, runner)) ?? [];
    return [
      ...files.filter(({ kind }) => kind === "file"),
      ...others.filter(({ kind }) => kind !== "file"),
    ];
  }
}
