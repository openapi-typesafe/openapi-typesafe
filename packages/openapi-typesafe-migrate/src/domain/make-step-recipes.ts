import type { TextRange } from "./make-line-text.js";
import { type MakeRule, readMakeLines } from "./make-lines.js";

/**
 * The recipe lines that `make` runs for its goals in a Makefile, as the shell gets them, for what
 * a CI step writes to `$GITHUB_ENV` (github-env-scripts.ts). make builds each goal (the first
 * target without one) after its prerequisites, so the recipes of the rules a goal reaches run.
 * The tool reads more than run where it cannot tell (a pattern rule may build any target: then
 * every recipe), and nothing it cannot read: a Makefile that includes others, evaluates text or
 * computes a target, or a recipe whose make expansion the tool does not know, is one unknown text.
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

/** The recipes `make` runs for `goals` (none for the default one) in a Makefile's text. */
export function reachedRecipes(text: string, goals: readonly string[]): (string | undefined)[] {
  const lines = readMakeLines(text);
  const isUnread =
    lines.includes.length > 0 ||
    lines.uncertain.length > 0 ||
    EVAL_CALLS.some((call) => text.includes(call)) ||
    lines.rules.some(({ targets, prerequisites }) =>
      [...targets, ...prerequisites].some(isComputed),
    );
  if (isUnread) {
    return [...UNKNOWN];
  }
  const rules = reachedRules(lines.rules, goals.length > 0 ? goals : defaultGoal(lines.rules));
  return rules.flatMap((rule) => rule.recipes.map((range) => recipeText(text, rule, range)));
}

const isComputed = (word: string): boolean => word.includes(DOLLAR);
/** A rule for many targets by a pattern (`%.o: %.c`) or a suffix rule (`.c.o:`). */
const isPattern = (target: string): boolean =>
  target.includes(PATTERN) || (target.startsWith(SPECIAL_TARGET) && target.indexOf(".", 1) > 0);

/** The goal make builds without one: the first target that is no pattern nor a special one. */
function defaultGoal(rules: readonly MakeRule[]): string[] {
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
 * The rules the goals reach through their prerequisites. A reached target with no recipe of an
 * explicit rule may be built by any pattern rule: then every rule is read.
 */
function reachedRules(rules: readonly MakeRule[], goals: readonly string[]): MakeRule[] {
  const byTarget = new Map<string, MakeRule[]>();
  for (const rule of rules) {
    for (const target of rule.targets) {
      const found = byTarget.get(target) ?? [];
      found.push(rule);
      byTarget.set(target, found);
    }
  }
  const hasPatterns = rules.some(({ targets }) => targets.some(isPattern));
  const reached = new Set<MakeRule>();
  const seen = new Set<string>();
  const pending = [...goals];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const own = byTarget.get(name) ?? [];
    if (hasPatterns && !own.some((rule) => rule.recipes.length > 0)) {
      return [...rules];
    }
    for (const rule of own) {
      reached.add(rule);
      pending.push(...rule.prerequisites);
    }
  }
  return rules.filter((rule) => reached.has(rule));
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
