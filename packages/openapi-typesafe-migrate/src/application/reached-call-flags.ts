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

/** A call with the old flags it gives, and the lines its command is on. */
export interface FlaggedCall {
  readonly callee: ReachedCallee;
  /** The callee as the command writes it (`ci::gen`). */
  readonly word: string;
  readonly flags: readonly string[];
  readonly lines: readonly number[];
  /**
   * Whether a reading of the call by the graph answers for its flags: it takes no value of a
   * module's variable or of a recipe's option for a flag, and knows no program it cannot see.
   */
  readonly isAnswerable: boolean;
}

const VALUE_MARK = "=";
const END_OF_OPTIONS = "--";
const JUST = "just";
/** The programs that run a script, and whether they pass on only the words after `--`. */
const SCRIPT_RUNNERS: ReadonlyMap<string, boolean> = new Map([
  ...(["pnpm", "yarn", "bun", "turbo", "nx"] as const).map((name) => [name, false] as const),
  ...(["npm", "node", "run-s", "run-p", "npm-run-all"] as const).map(
    (name) => [name, true] as const,
  ),
]);
/** What a runner writes between a project or module and the name (`app:gen`, `ci::gen`). */
const QUALIFIERS: ReadonlyMap<string, string> = new Map([
  ["nx", ":"],
  ["turbo", "#"],
  [JUST, "::"],
]);
const WINDOWS_ENDING_RE = /\.(?:cmd|exe)$/;
/** A word the shell, make, cmd or a template fills. */
const EXPANSION_RE = /[$%]|^\{\{$/;
/** The end of an assignment (`a=(`, `CMD="`): its words run where the text uses the name. */
const ASSIGNED_RE = /=$/;
/** The end of a key, whose value the text does not say how it uses. */
const KEY_RE = /:$/;

/** What stands before a word of a command. */
interface Before {
  readonly runner: string | undefined;
  readonly hasExpansion: boolean;
  readonly hasKey: boolean;
}

/** The distinct old flags after a word: all of them, and those after the first `--`. */
interface After {
  readonly all: readonly string[];
  readonly passed: readonly string[];
}

/** The old flag a word passes: the flag itself, or `--flag=value`. */
function oldFlagOf(word: string): string | undefined {
  const mark = word.indexOf(VALUE_MARK);
  const flag = mark < 0 ? word : word.slice(0, mark);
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

const programOf = (word: string): string => lastSegment(word).replace(WINDOWS_ENDING_RE, "");

/** The name of a callee in a word, without the project or module before it. */
function nameIn(word: string, runner: string | undefined): string {
  const mark = QUALIFIERS.get(runner ?? "");
  return mark === undefined ? word : word.slice(word.lastIndexOf(mark) + 1).replace(/^:/, "");
}

/** The flags after the name that a command gives the callee, or undefined where it is no call. */
function flagsOf(callee: ReachedCallee, before: Before, after: After) {
  const { runner } = before;
  if (callee.kind === "file") {
    return after.all;
  }
  if (runner === undefined) {
    const isOpen = before.hasExpansion || before.hasKey;
    return isOpen || callee.kind === "function" ? after.all : undefined;
  }
  if (callee.kind === "recipe") {
    return runner === JUST ? after.all : undefined;
  }
  const isPassedAfterDashes = SCRIPT_RUNNERS.get(runner);
  if (callee.kind === "function" || isPassedAfterDashes === undefined) {
    return undefined;
  }
  return isPassedAfterDashes ? after.passed : after.all;
}

/** The callees of the plan by the name a text calls them. */
export class CalledNames {
  private readonly byName = new Map<string, ReachedCallee[]>();

  constructor(callees: readonly ReachedCallee[]) {
    for (const callee of callees) {
      pushTo(this.byName, callee.name, callee);
    }
  }

  /** The calls of the callees with old flags in one command (above). */
  callsIn({ words, lines }: ScannedCommand): FlaggedCall[] {
    const after = followers(words);
    const set = words.flatMap((word) => valueFlagOf(word) ?? []);
    const places = [...new Set(lines)];
    const hasUnread = hasUnreadValue(words);
    const found = new Map<ReachedCallee, FlaggedCall>();
    let before: Before = { runner: undefined, hasExpansion: false, hasKey: false };
    for (const [index, word] of words.entries()) {
      for (const callee of this.named(word, before.runner)) {
        const given = flagsOf(callee, before, after[index] as After);
        // A value may stand before the recipe: `just f=-it gen`.
        const isJust = (before.runner ?? JUST) === JUST;
        const values = callee.kind === "recipe" && isJust ? set : [];
        const flags = given === undefined ? [] : [...new Set([...values, ...given])];
        const isSeen = before.runner !== undefined || !before.hasExpansion;
        const isAnswerable =
          callee.kind === "file" || (isSeen && !(callee.kind === "recipe" && hasUnread));
        // The first call of a callee in a command holds the flags of every later one.
        if (flags.length > 0 && !found.has(callee)) {
          found.set(callee, { callee, word, flags, lines: places, isAnswerable });
        }
      }
      const program = programOf(word);
      before = {
        runner: SCRIPT_RUNNERS.has(program) || program === JUST ? program : before.runner,
        hasExpansion: before.hasExpansion || EXPANSION_RE.test(word) || ASSIGNED_RE.test(word),
        hasKey: before.hasKey || KEY_RE.test(word),
      };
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
