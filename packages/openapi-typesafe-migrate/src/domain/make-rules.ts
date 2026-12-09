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

/** A prerequisite written with a pattern, and the targets of its rule. */
interface PatternPrerequisite {
  readonly written: string;
  readonly targets: readonly string[];
}

/**
 * The rules by the prerequisites they list as written, made when a value first asks (ADR-048,
 * seventeenth and eighteenth reviews): a literal prerequisite is looked up, a pattern matched,
 * and a rule whose list has a reference may need any target.
 */
interface PrerequisiteIndex {
  readonly literal: ReadonlyMap<string, readonly string[]>;
  readonly patterns: readonly PatternPrerequisite[];
  readonly anyNeeding: readonly string[];
}

/**
 * The targets that list `target` by a literal or a pattern; a name with a reference, by any. A
 * pattern rule's target (`%.gen`) is built for each literal prerequisite it matches (`top:
 * x.gen`), so the rules that list those need it too (ADR-048, nineteenth review).
 */
function needingOf({ literal, patterns }: PrerequisiteIndex, target: string): string[] {
  const fromPatterns = patterns.filter(({ written }) => targetMatches(written, target) !== "never");
  const isPattern = readTarget(target).suffix !== undefined;
  const matched = isPattern
    ? [...literal].filter(([written]) => targetMatches(target, written) === "always")
    : [];
  return [
    ...(literal.get(target) ?? []),
    ...matched.flatMap(([, targets]) => targets),
    ...fromPatterns.flatMap(({ targets }) => targets),
  ];
}

function prerequisiteIndex(rules: readonly MakeRule[]): PrerequisiteIndex {
  const literal = new Map<string, string[]>();
  const patterns: PatternPrerequisite[] = [];
  const anyNeeding: string[] = [];
  for (const { prerequisites, targets } of rules) {
    for (const written of new Set(prerequisites)) {
      if (written.includes(REFERENCE)) {
        anyNeeding.push(...targets);
      } else if (written.includes(PATTERN)) {
        patterns.push({ written, targets });
      } else {
        literal.set(written, literal.get(written) ?? []);
        literal.get(written)?.push(...targets);
      }
    }
  }
  return { literal, patterns, anyNeeding: [...new Set(anyNeeding)] };
}
