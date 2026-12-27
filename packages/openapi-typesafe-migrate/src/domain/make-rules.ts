import type { MakeRule } from "./make-lines.js";
import {
  fileNameOf,
  hasDirectory,
  literalsMatching,
  type PrerequisiteIndex,
  patternMatches,
  patternsMatching,
  prerequisiteIndex,
  REFERENCE,
  type ReadTarget,
  readTarget,
  ruleMatches,
} from "./make-prerequisites.js";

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
 * not to `gen`, and `a\%b%: X = 1` to `a%b1` (make-prerequisites.ts, readTarget).
 */

/** Whether a written target names a target: surely, perhaps (a reference), or not. */
export type TargetMatch = "always" | "maybe" | "never";

/** The name of a rule's written target: unquoted when it has no pattern, else as written. */
export function ruleTargetName(written: string): string {
  const { prefix, suffix } = readTarget(written);
  return suffix === undefined ? prefix : written;
}

/** Whether a rule's written target is a pattern (`gen%`, not the quoted `a\%b`). */
export const isPatternTarget = (written: string): boolean =>
  readTarget(written).suffix !== undefined;

/**
 * Whether a target as written in an assignment (`gen`, `%.ts`, `$(TARGETS)`) names the target
 * `name` of a rule (as `ruleTargetName` gives it), written there with references too. The name
 * of a pattern rule (`isPatternRule`) stands for each file the rule builds, not for itself.
 */
export function targetMatches(written: string, name: string, isPatternRule = false): TargetMatch {
  if (written.includes(REFERENCE) || name.includes(REFERENCE)) {
    return "maybe";
  }
  const read = readTarget(written);
  const rule = readTarget(name);
  if (isPatternRule && written !== name) {
    return ruleTargetMeets(read, rule) ? "maybe" : "never";
  }
  if (read.suffix === undefined) {
    return read.prefix === name ? "always" : "never";
  }
  return patternMatches(read, name) ? "always" : "never";
}

/**
 * Whether an assignment's target may name a file that a pattern rule builds (ADR-048,
 * twenty-first review): a plain target the rule matches (`x.o: P = 1` for `%.o:`), or a pattern
 * that names some file the rule matches too (`d/%.o: P = 1` for `%.o:`). The rule's pattern
 * without a `/` matches a file name's last part (make-prerequisites.ts, ruleMatches), so only the
 * last part of the assignment's prefix is compared then. Such an assignment holds for some of
 * the rule's files only, so the recipe reads it as one more value.
 */
function ruleTargetMeets(read: ReadTarget, rule: ReadTarget): boolean {
  if (read.suffix === undefined) {
    return ruleMatches(rule, read.prefix);
  }
  const prefix = hasDirectory(rule) ? read.prefix : fileNameOf(read.prefix);
  const isPrefixShared = prefix.startsWith(rule.prefix) || rule.prefix.startsWith(prefix);
  const ruleSuffix = rule.suffix ?? "";
  return isPrefixShared && (read.suffix.endsWith(ruleSuffix) || ruleSuffix.endsWith(read.suffix));
}

/** What the rules of a Makefile say about where a text is and which targets need which. */
export interface MakeTargets {
  /** The targets whose recipe holds the offset, or undefined outside a recipe. */
  readonly recipeTargets: (offset: number) => readonly string[] | undefined;
  /**
   * The targets that list `target` among their prerequisites, by a literal name or a pattern.
   * Their assignments give the values when make builds `target` for them, however deep
   * (make-dependent-values.ts); it can build it alone too, so each is one more alternative.
   */
  readonly needing: (target: string) => readonly string[];
  /** The targets whose prerequisite list has a reference, which may name any target. */
  readonly anyNeeding: () => readonly string[];
}

/** A rule head or a recipe line of a rule, and the rule's targets. */
interface RuleSpan {
  readonly start: number;
  readonly end: number;
  readonly targets: readonly string[];
}

/** The heads and recipe lines of the rules, by where they start. */
function ruleSpans(rules: readonly MakeRule[]): RuleSpan[] {
  const spans = rules.flatMap((rule) =>
    [rule, ...rule.recipes].map(({ start, end }) => ({ start, end, targets: rule.targets })),
  );
  return spans.sort((left, right) => left.start - right.start);
}

/**
 * The targets of the rule whose head or recipe line holds `offset`: a binary search over the
 * spans, which make lines never overlap, so a Makefile of many lines reads each in log time.
 */
function targetsAt(spans: readonly RuleSpan[], offset: number): readonly string[] | undefined {
  let low = 0;
  let high = spans.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((spans[middle] as RuleSpan).start <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  const span = spans[low];
  return span !== undefined && span.start <= offset && offset <= span.end
    ? span.targets
    : undefined;
}

/** The targets of a Makefile, from its rules. */
export function makeTargets(rules: readonly MakeRule[]): MakeTargets {
  const spans = ruleSpans(rules);
  let index: PrerequisiteIndex | undefined;
  const read = (): PrerequisiteIndex => {
    index ??= prerequisiteIndex(rules);
    return index;
  };
  return {
    recipeTargets: (offset) => targetsAt(spans, offset),
    needing: (target) => needingOf(read(), target),
    anyNeeding: () => read().anyNeeding,
  };
}

/**
 * The targets that list `target` by a literal or a pattern; a name with a reference, by any. A
 * pattern rule's target (`%.gen`) is built for each literal prerequisite it matches (`top:
 * x.gen`), so the rules that list those need it too (ADR-048, nineteenth review).
 */
function needingOf(index: PrerequisiteIndex, target: string): string[] {
  const read = readTarget(target);
  const isPattern = read.suffix !== undefined && !target.includes(REFERENCE);
  const matched = isPattern ? literalsMatching(index, read) : [];
  return [
    ...(index.literal.get(target) ?? []),
    ...matched.flatMap((name) => index.literal.get(name) ?? []),
    ...patternsMatching(index, target).flatMap(({ targets }) => targets),
  ];
}
