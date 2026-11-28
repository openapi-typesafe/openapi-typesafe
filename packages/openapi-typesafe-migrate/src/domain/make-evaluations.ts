import { maskedExpansion } from "./expansion-masks.js";
import { blanked } from "./make-assignments.js";
import { EVAL, type FunctionCall, functionArguments } from "./make-expansions.js";
import type { TextRange } from "./make-line-text.js";
import { type MakeAssignment, type MakeLines, readMakeLines } from "./make-lines.js";
import { referenceCloses } from "./make-reference-closes.js";

/**
 * The text that `$(eval …)` reads as Makefile text: its argument (`$(eval GEN := npx …)`), and
 * the value of each variable the argument references (`define RULE … endef`, then
 * `$(eval $(RULE))` or `$(eval $(call RULE,x))`). The assignments in it are Makefile
 * assignments, marked as evaluated: make runs them where it expands the call, which the tool
 * does not follow, so the variables they set may have their values anywhere (make-values.ts).
 * Make expands that text once before eval reads it, which turns `$$` into `$`: `$$(GEN)` in a
 * template is a reference to `GEN` in the text eval reads. A `$(value NAME)` gives the value
 * unexpanded, so its `$$` stays.
 */

/** A reference in an eval argument: `$(NAME)`, `${NAME}`, `$(call NAME,…)`, `$(value NAME)`. */
const REFERENCED_NAME_RE = /\$[({](?:(call|value)[ \t]+)?([^\s:#=$(){},]+)/g;
const VALUE_FUNCTION = "value";
/** A run of two or more `$`: make reads its pairs from the left, each `$$` an escaped `$`. */
const DOLLAR_RUN_RE = /\$\$+/g;
const DOLLAR = "$";
const BLANK = " ";
/** A character that parts a run of `$` after it from the text before: a blank or an operator. */
const WORD_BREAK_RE = /[\s;&|()<>]/;

/** What `$(eval …)` reads: the call arguments, and the lines of all evaluated text. */
export interface EvaluatedText {
  readonly calls: readonly FunctionCall[];
  readonly lines: Pick<MakeLines, "assignments" | "hidden">;
  /** Where make expands the evaluated text before eval reads it. */
  readonly expanded: readonly TextRange[];
}

/** The value of an assignment, with the name it is the value of. */
interface NamedValue extends TextRange {
  readonly name: string;
}

/**
 * What one part of a Makefile adds to the evaluated text: its eval calls, and the values it adds
 * (see `evaluatedParts`). `referenced` holds the names that the part's eval arguments
 * reference, and whether one of the references expands it (not `value`).
 */
interface EvaluatedPart {
  readonly calls: readonly FunctionCall[];
  readonly values: readonly NamedValue[];
  readonly referenced: ReadonlyMap<string, boolean>;
}

/** The evaluated text that each next part of a growing Makefile adds. */
type EvaluatedParts = (text: string, from: number, lines: MakeLines) => EvaluatedPart;

/** The names that eval arguments reference, with whether each is expanded (not `value`). */
function referencedNames(
  plain: string,
  calls: readonly FunctionCall[],
  offset: number,
): Map<string, boolean> {
  const names = new Map<string, boolean>();
  for (const { start, end } of calls) {
    const argument = plain.slice(start - offset, end - offset);
    for (const [, function_, name] of argument.matchAll(REFERENCED_NAME_RE)) {
      const isExpanded = function_ !== VALUE_FUNCTION;
      names.set(name as string, (names.get(name as string) ?? false) || isExpanded);
    }
  }
  return names;
}

/**
 * The one rule of what eval reads, for a Makefile read part by part. Each call reads the part of
 * `text` from `from`, whose `lines` are given, and gives its eval calls, the values of the names
 * its calls reference first (in any part read so far), and its own values of names referenced
 * before. A Makefile read whole is one part from 0, which gives all of its evaluated text.
 */
function evaluatedParts(): EvaluatedParts {
  const names = new Set<string>();
  const valuesByName = new Map<string, NamedValue[]>();
  return (text, from, lines) => {
    const calls = partCalls(text, from, lines);
    const own = lines.assignments.map(namedValue);
    for (const value of own) {
      const values = valuesByName.get(value.name) ?? [];
      valuesByName.set(value.name, values);
      values.push(value);
    }
    const referenced = referencedNames(calls.plain, calls.found, from);
    const values = [
      ...own.filter(({ name }) => names.has(name)),
      ...[...referenced.keys()]
        .filter((name) => !names.has(name))
        .flatMap((name) => valuesByName.get(name) ?? []),
    ];
    for (const name of referenced.keys()) {
      names.add(name);
    }
    return { calls: calls.found, values, referenced };
  };
}

/** The evaluated text of a Makefile, read whole as one part. */
export function evaluatedText(text: string, lines: MakeLines): EvaluatedText {
  const { calls, values, referenced } = evaluatedParts()(text, 0, lines);
  const read = [...calls, ...values].map(({ start, end }) =>
    readMakeLines(text, { from: start, to: end, isEvaluated: true }),
  );
  const expandedValues = values.filter(({ name }) => referenced.get(name) === true);
  return {
    calls,
    lines: {
      assignments: read.flatMap(({ assignments }) => assignments),
      hidden: read.flatMap(({ hidden }) => hidden),
    },
    expanded: [...calls, ...expandedValues].map(({ start, end }) => ({ start, end })),
  };
}

/** The assignments of the Makefile lines in the text ranges, read as evaluated text. */
const evaluatedIn = (text: string, ranges: readonly TextRange[]): MakeAssignment[] =>
  ranges.flatMap(
    ({ start, end }) =>
      readMakeLines(text, { from: start, to: end, isEvaluated: true }).assignments,
  );

/** The assignments of evaluated text, read part by part as the text of a Makefile grows. */
export type EvaluatedAssignments = (
  text: string,
  from: number,
  lines: MakeLines,
) => MakeAssignment[];

/**
 * A reader of the assignments that the evaluated text of a growing Makefile adds, for a reader
 * that reads each part once (make-include-values.ts). It follows the rule of `evaluatedParts`,
 * so together the parts give the assignments that `evaluatedText` gives for the whole text.
 */
export function evaluatedAssignments(): EvaluatedAssignments {
  const partOf = evaluatedParts();
  return (text, from, lines) => {
    const { calls, values } = partOf(text, from, lines);
    return evaluatedIn(text, [...calls, ...values]);
  };
}

/** The value of an assignment, with its name. */
const namedValue = ({ name, valueStart, valueEnd }: MakeAssignment): NamedValue => ({
  name,
  start: valueStart,
  end: valueEnd,
});

/** The eval calls of the part of `text` from `from`, and the part without make's own text. */
function partCalls(text: string, from: number, lines: MakeLines) {
  const shifted = lines.hidden.map(({ start, end }) => ({ start: start - from, end: end - from }));
  const plain = blanked(text.slice(from), shifted);
  return { plain, found: functionArguments(plain, EVAL, from) };
}

/**
 * A run of `$` as make's expansion leaves it: each pair from the left is one `$`, and an odd last
 * `$` starts a reference. The blanks that keep the offsets go before the run, so the `$` that are
 * left stay next to the text they expand: `$$$$GEN` is `  $$GEN`, the shell's `$GEN` in a recipe.
 */
function expandedRun(run: string): string {
  const pairs = Math.floor(run.length / 2);
  return `${BLANK.repeat(pairs)}${DOLLAR.repeat(run.length - pairs)}`;
}

/**
 * A range of eval text with each run of `$` as make's expansion leaves it (`expandedRun`). A
 * run glued to the text before it (any character but a blank or an operator) becomes one masked
 * word, as an expansion in a recipe does (expansion-masks.ts), with the reference after it when
 * a close on its logical line ends one right after it: eval leaves an expansion glued there
 * whatever the length of the run (`openapi-typescript$$(V)` is make's `$(V)`,
 * `openapi-typescript$$$$(V)` the recipe's `$$(V)` and `openapi-typescript$$$$V` its `$$V`,
 * which the shell gets as `$(V)` and `$V`). It stays glued to the text before it instead of
 * being parted from it by the blanks that keep the offsets (round 7: `openapi-typescript$$$$V`
 * was read as the name and `$V`, and renamed). A run that starts a word (`$$(GEN) a.yaml`) is
 * read as make leaves it.
 */
function expandedRange(range: string): string {
  const closes = referenceCloses(range);
  const parts: string[] = [];
  let copiedUpTo = 0;
  for (const { 0: run, index } of range.matchAll(DOLLAR_RUN_RE)) {
    if (index < copiedUpTo) {
      continue;
    }
    const after = index + run.length;
    const isGlued = index > 0 && !WORD_BREAK_RE.test(range[index - 1] as string);
    const referenceStop = isGlued ? (closes.get(after) ?? after) : undefined;
    const replaced =
      referenceStop === undefined ? expandedRun(run) : maskedExpansion(referenceStop - index);
    parts.push(range.slice(copiedUpTo, index), replaced);
    copiedUpTo = referenceStop ?? after;
  }
  parts.push(range.slice(copiedUpTo));
  return parts.join("");
}

/** Ranges that overlap one another, in their own order, and the span that holds them all. */
interface RangeGroup extends TextRange {
  readonly ranges: readonly TextRange[];
}

/** The groups of overlapping ranges, by where they start; each keeps the order of `ranges`. */
function overlappingGroups(ranges: readonly TextRange[]): RangeGroup[] {
  const startOf = (index: number): number => (ranges[index] as TextRange).start;
  const order = ranges.map((_, index) => index).sort((a, b) => startOf(a) - startOf(b));
  const groups: { start: number; end: number; members: number[] }[] = [];
  for (const index of order) {
    const { start, end } = ranges[index] as TextRange;
    const last = groups.at(-1);
    if (last !== undefined && start < last.end) {
      last.end = Math.max(last.end, end);
      last.members.push(index);
    } else {
      groups.push({ start, end, members: [index] });
    }
  }
  return groups.map(({ start, end, members }) => ({
    start,
    end,
    ranges: members.sort((a, b) => a - b).map((index) => ranges[index] as TextRange),
  }));
}

/** The text of a group with each of its ranges expanded in turn, a nested one again. */
function expandedGroup(text: string, group: RangeGroup): string {
  let expanded = text.slice(group.start, group.end);
  for (const { start, end } of group.ranges) {
    const [from, to] = [start - group.start, end - group.start];
    const range = expandedRange(expanded.slice(from, to));
    expanded = `${expanded.slice(0, from)}${range}${expanded.slice(to)}`;
  }
  return expanded;
}

/**
 * The text with each `$$` in `ranges` as the `$` that make's expansion leaves there. A range
 * inside another (eval text that evaluates text) is expanded again after it. Each group of
 * overlapping ranges is copied apart, and the pieces are joined once: copying the whole text
 * per range cost the square of a Makefile of many eval calls.
 */
export function withExpandedEscapes(text: string, ranges: readonly TextRange[]): string {
  const parts: string[] = [];
  let copiedUpTo = 0;
  for (const group of overlappingGroups(ranges)) {
    parts.push(text.slice(copiedUpTo, group.start), expandedGroup(text, group));
    copiedUpTo = group.end;
  }
  parts.push(text.slice(copiedUpTo));
  return parts.join("");
}
