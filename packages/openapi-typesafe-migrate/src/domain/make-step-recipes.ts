import { appendAll } from "./list-append.js";
import type { TextRange } from "./make-line-text.js";
import type { MakeLines } from "./make-line-types.js";
import { type MakeRule, readMakeLines } from "./make-lines.js";

/**
 * The recipe lines that `make` runs for its goals in a Makefile, as the shell gets them, for what
 * a CI step writes to `$GITHUB_ENV` (github-env-scripts.ts). make builds each goal (the first
 * target, or `.DEFAULT_GOAL`, without one) after its prerequisites, so the recipes of the rules a
 * goal reaches run. The tool reads more than run where it cannot tell (a pattern rule may build
 * any target: then every recipe), and nothing it cannot read: a Makefile that includes others,
 * evaluates text or computes a target or its default goal, or a recipe whose make expansion the
 * tool does not know, is one unknown text.
 */

/** A recipe text the tool cannot read: it may write any name. */
const UNKNOWN: readonly (string | undefined)[] = [undefined];
const DOLLAR = "$";
const PATTERN = "%";
const SPECIAL_TARGET = ".";
const PATH_SEPARATOR = "/";
const EVAL_CALLS: readonly string[] = ["$(eval", "${eval"];
/** make's own variable for itself, which a recipe runs for a sub-make. */
const MAKE_REFERENCES: readonly string[] = ["$(MAKE)", `\${MAKE}`];
const MAKE_PROGRAM = "make";
/**
 * The automatic variables of one character (`$@`, `$<`, …): the names of files of the rule,
 * which a recipe reads as words, not as code.
 */
const AUTOMATIC: ReadonlySet<string> = new Set(["@", "<", "^", "+", "?", "*", "|", "%"]);
const FILE_WORD = "file";
/** The characters make takes off a recipe line before the shell gets it. */
const RECIPE_FLAGS_RE = /^[ \t@+-]*/;
const DEFAULT_GOAL_NAME = ".DEFAULT_GOAL";
/** The operators that set a value as written; `+=`, `?=` and `!=` may give more or other text. */
const PLAIN_OPERATORS: ReadonlySet<string> = new Set(["=", ":=", "::=", ":::="]);
const BLANK_RE = /\s/;
const GOAL_SEPARATOR = "\n";

/** A Makefile as the recipes of its goals need it: its rules by target, read once. */
interface ReadMakefile {
  readonly rules: readonly MakeRule[];
  readonly byTarget: ReadonlyMap<string, readonly MakeRule[]>;
  readonly hasPatterns: boolean;
  /** The goal without one; undefined where the run decides it. */
  readonly defaultGoal: readonly string[] | undefined;
}

/**
 * The recipes a Makefile's goals reach. Each CI step that runs `make` asks again: the file is
 * read once, and the recipes of each list of goals once (review round 14: a workflow of many
 * `make` steps read the Makefile for each step).
 */
export class MakefileRecipes {
  private readonly reachedByGoals = new Map<string, readonly (string | undefined)[]>();
  private readonly text: string;
  private readonly read: ReadMakefile | undefined;

  private constructor(text: string, read: ReadMakefile | undefined) {
    this.text = text;
    this.read = read;
  }

  /** The recipes of a Makefile's text; one the tool cannot read gives unknown text. */
  static of(text: string): MakefileRecipes {
    const lines = readMakeLines(text);
    const isUnread =
      lines.includes.length > 0 ||
      lines.uncertain.length > 0 ||
      EVAL_CALLS.some((call) => text.includes(call)) ||
      lines.rules.some(({ targets, prerequisites }) =>
        [...targets, ...prerequisites].some(isComputed),
      );
    return new MakefileRecipes(text, isUnread ? undefined : readMakefile(text, lines));
  }

  /** The recipe texts `make` runs for `goals` (the default goal for none), in file order. */
  reached(goals: readonly string[]): readonly (string | undefined)[] {
    const key = goals.join(GOAL_SEPARATOR);
    const known = this.reachedByGoals.get(key);
    if (known !== undefined) {
      return known;
    }
    const wanted = goals.length > 0 ? goals : this.read?.defaultGoal;
    const found =
      this.read === undefined || wanted === undefined
        ? UNKNOWN
        : reachedRules(this.read, wanted).flatMap((rule) =>
            rule.recipes.map((range) => recipeText(this.text, rule, range)),
          );
    this.reachedByGoals.set(key, found);
    return found;
  }
}

/** The rules of a Makefile by target, and its default goal. */
function readMakefile(text: string, lines: MakeLines): ReadMakefile {
  const byTarget = new Map<string, MakeRule[]>();
  for (const rule of lines.rules) {
    for (const target of rule.targets) {
      const found = byTarget.get(target) ?? [];
      found.push(rule);
      byTarget.set(target, found);
    }
  }
  const hasPatterns = lines.rules.some(({ targets }) => targets.some(isPattern));
  return { rules: lines.rules, byTarget, hasPatterns, defaultGoal: defaultGoal(text, lines) };
}

const isComputed = (word: string): boolean => word.includes(DOLLAR);
/** A rule for many targets by a pattern (`%.o: %.c`) or a suffix rule (`.c.o:`). */
const isPattern = (target: string): boolean =>
  target.includes(PATTERN) || (target.startsWith(SPECIAL_TARGET) && target.indexOf(".", 1) > 0);

/**
 * The goal make builds without one: the value of `.DEFAULT_GOAL` where the file sets it as plain
 * text, else the first target. Undefined where the file computes it, adds to it or sets it in a
 * conditional or for some targets, so the goal is one the run decides.
 */
function defaultGoal(text: string, lines: MakeLines): string[] | undefined {
  const sets = lines.assignments.filter(({ name }) => name === DEFAULT_GOAL_NAME);
  const last = sets.at(-1);
  if (last === undefined) {
    return firstTarget(lines.rules);
  }
  const value = text.slice(last.valueStart, last.valueEnd).trim();
  const isPlain =
    lines.conditionals.length === 0 &&
    sets.every(({ operator, targets }) => PLAIN_OPERATORS.has(operator) && targets === undefined) &&
    value !== "" &&
    !isComputed(value) &&
    !BLANK_RE.test(value);
  return isPlain ? [value] : undefined;
}

/** The first target of a Makefile that is no pattern nor a special one. */
function firstTarget(rules: readonly MakeRule[]): string[] {
  for (const { targets } of rules) {
    const goal = targets.find(
      (target) =>
        !isPattern(target) &&
        (!target.startsWith(SPECIAL_TARGET) || target.includes(PATH_SEPARATOR)),
    );
    if (goal !== undefined) {
      return [goal];
    }
  }
  return [];
}

/**
 * The rules the goals reach through their prerequisites, in file order. A reached target with no
 * recipe of an explicit rule may be built by any pattern rule: then every rule is read.
 */
function reachedRules(read: ReadMakefile, goals: readonly string[]): readonly MakeRule[] {
  const reached = new Set<MakeRule>();
  const seen = new Set<string>();
  const pending = [...goals];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const own = read.byTarget.get(name) ?? [];
    if (read.hasPatterns && !own.some((rule) => rule.recipes.length > 0)) {
      return read.rules;
    }
    for (const rule of own) {
      reached.add(rule);
      appendAll(pending, rule.prerequisites);
    }
  }
  return read.rules.filter((rule) => reached.has(rule));
}

/**
 * The text the shell gets for a recipe line: without the recipe prefix and make's flags, `$$`
 * as `$`, `$(MAKE)` as `make` and an automatic variable as a file word; undefined for a line
 * with another make expansion, whose text the tool does not know.
 */
function recipeText(text: string, rule: MakeRule, range: TextRange): string | undefined {
  const start = text[range.start] === rule.recipePrefix ? range.start + 1 : range.start;
  const written = text.slice(start, range.end).replace(RECIPE_FLAGS_RE, "");
  const parts: string[] = [];
  let index = 0;
  for (let at = written.indexOf(DOLLAR); at !== -1; at = written.indexOf(DOLLAR, index)) {
    const expansion = expansionAt(written, at);
    if (expansion === undefined) {
      return undefined;
    }
    parts.push(written.slice(index, at), expansion.text);
    index = at + expansion.length;
  }
  return [...parts, written.slice(index)].join("");
}

/** What the shell gets for the make expansion at `at`, and its length; undefined if unknown. */
function expansionAt(written: string, at: number): { text: string; length: number } | undefined {
  if (written[at + 1] === DOLLAR) {
    return { text: DOLLAR, length: 2 };
  }
  const make = MAKE_REFERENCES.find((reference) => written.startsWith(reference, at));
  if (make !== undefined) {
    return { text: MAKE_PROGRAM, length: make.length };
  }
  return AUTOMATIC.has(written[at + 1] ?? "") ? { text: FILE_WORD, length: 2 } : undefined;
}
