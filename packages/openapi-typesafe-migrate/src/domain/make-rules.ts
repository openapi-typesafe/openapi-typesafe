import type { MakeRule } from "./make-lines.js";

/**
 * The rules of a Makefile: which targets a recipe line builds, and which targets need others
 * built first. A variable set for some targets only (`gen: GEN += -it`) is the value in their
 * recipes, and make gives it to the prerequisites it builds for them too. Make expands a
 * reference in a target or prerequisite list (`$(LINT_TARGETS): GEN = grep`) before it reads
 * the rule, so such a list may name any target: the tool does not compute it.
 */

/**
 * The first unquoted `%` in a target matches any text of one character or more: a pattern rule
 * or a pattern-specific variable. Make reads it with `find_percent`: a backslash before a `%`
 * quotes it, backslashes before a `%` are halved, and the text after the pattern `%` is kept as
 * written (`r%s\%` matches `rxs\%`). GNU make 4.3 and 4.4.1 give `gen%: V = 1` to `genx` and
 * not to `gen`, and `a\%b%: X = 1` to `a%b1`.
 */
const PATTERN = "%";
const BACKSLASH = "\\";
/** A reference in a written target: make expands it to names the tool does not know. */
const REFERENCE = "$";

/** Whether a written target names a target: surely, perhaps (a reference), or not. */
export type TargetMatch = "always" | "maybe" | "never";

/** A written target as make reads it: its text up to the pattern `%`, and the text after it. */
interface ReadTarget {
  readonly prefix: string;
  /** The text after the pattern `%`, or undefined when the target has no pattern. */
  readonly suffix: string | undefined;
}

/** The number of backslashes right before `index`. */
function backslashesBefore(text: string, index: number): number {
  let count = 0;
  while (text[index - count - 1] === BACKSLASH) {
    count++;
  }
  return count;
}

/** A written target read as make reads it (see `PATTERN`). */
function readTarget(written: string): ReadTarget {
  const parts: string[] = [];
  let copied = 0;
  for (let at = written.indexOf(PATTERN); at !== -1; at = written.indexOf(PATTERN, at + 1)) {
    const backslashes = backslashesBefore(written, at);
    parts.push(written.slice(copied, at - backslashes), BACKSLASH.repeat(backslashes >> 1));
    copied = at + PATTERN.length;
    if (backslashes % 2 === 0) {
      return { prefix: parts.join(""), suffix: written.slice(copied) };
    }
    parts.push(PATTERN);
  }
  parts.push(written.slice(copied));
  return { prefix: parts.join(""), suffix: undefined };
}

/** The name of a rule's written target: unquoted when it has no pattern, else as written. */
export function ruleTargetName(written: string): string {
  const { prefix, suffix } = readTarget(written);
  return suffix === undefined ? prefix : written;
}

/**
 * Whether a target as written in an assignment (`gen`, `%.ts`, `$(TARGETS)`) names the target
 * `name` of a rule (as `ruleTargetName` gives it), written there with references too.
 */
export function targetMatches(written: string, name: string): TargetMatch {
  if (written.includes(REFERENCE) || name.includes(REFERENCE)) {
    return "maybe";
  }
  const { prefix, suffix } = readTarget(written);
  if (suffix === undefined) {
    return prefix === name ? "always" : "never";
  }
  const isMatch =
    name.length > prefix.length + suffix.length && name.startsWith(prefix) && name.endsWith(suffix);
  return isMatch ? "always" : "never";
}

/** What the rules of a Makefile say about where a text is and which targets need which. */
export interface MakeTargets {
  /** The targets whose recipe holds the offset, or undefined outside a recipe. */
  readonly recipeTargets: (offset: number) => readonly string[] | undefined;
  /**
   * The targets that have `target` among their prerequisites, however deep, also those whose
   * prerequisite list has a reference, which may name it. Their assignments give the values when
   * make builds `target` for them; it can build it alone too, so each is one more alternative.
   */
  readonly dependents: (target: string) => ReadonlySet<string>;
}

/** The targets of the rules that list `target` among their prerequisites, surely or perhaps. */
const needing = (rules: readonly MakeRule[], target: string): string[] =>
  rules.flatMap((rule) =>
    rule.prerequisites.some((name) => targetMatches(name, target) !== "never") ? rule.targets : [],
  );

/** The dependents of `target`, however deep. */
function dependentsOf(rules: readonly MakeRule[], target: string): ReadonlySet<string> {
  const found = new Set<string>();
  for (let added = [target]; added.length > 0; ) {
    const next = added.flatMap((name) => needing(rules, name)).filter((name) => !found.has(name));
    for (const name of next) {
      found.add(name);
    }
    added = [...new Set(next)];
  }
  return found;
}

const holds = ({ start, end }: { start: number; end: number }, offset: number): boolean =>
  start <= offset && offset <= end;

/** The targets of a Makefile, from its rules. */
export function makeTargets(rules: readonly MakeRule[]): MakeTargets {
  const recipeTargets = (offset: number): readonly string[] | undefined =>
    rules.find(
      (rule) => holds(rule, offset) || rule.recipes.some((recipe) => holds(recipe, offset)),
    )?.targets;
  return { recipeTargets, dependents: (target) => dependentsOf(rules, target) };
}
