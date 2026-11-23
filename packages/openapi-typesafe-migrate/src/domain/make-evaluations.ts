import { blanked } from "./make-assignments.js";
import { EVAL, type FunctionCall, functionArguments } from "./make-expansions.js";
import type { TextRange } from "./make-line-text.js";
import { type MakeAssignment, type MakeLines, readMakeLines } from "./make-lines.js";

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

/** What `$(eval …)` reads: the call arguments, and the lines of all evaluated text. */
export interface EvaluatedText {
  readonly calls: readonly FunctionCall[];
  readonly lines: Pick<MakeLines, "assignments" | "hidden">;
  /** Where make expands the evaluated text before eval reads it. */
  readonly expanded: readonly TextRange[];
}

/**
 * The names that eval arguments reference, and whether each is expanded (not `value`). `plain`
 * is the text from `offset` on.
 */
function referencedNames(
  plain: string,
  calls: readonly FunctionCall[],
  offset = 0,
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
 * The evaluated text of a Makefile; `plain` is the text without make's comments and directives,
 * where the calls are looked for.
 */
export function evaluatedText(text: string, plain: string, lines: MakeLines): EvaluatedText {
  const calls = functionArguments(plain, EVAL);
  const names = referencedNames(plain, calls);
  const values = lines.assignments
    .filter((assignment) => names.has(assignment.name))
    .map(({ name, valueStart, valueEnd }) => ({ name, start: valueStart, end: valueEnd }));
  const read = [...calls, ...values].map(({ start, end }) =>
    readMakeLines(text, { from: start, to: end, isEvaluated: true }),
  );
  const expandedValues = values.filter(({ name }) => names.get(name) === true);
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
 * that reads each part once (make-include-values.ts). Each call reads the part of `text` from
 * `from`, whose `lines` are given, and gives the assignments it adds to those of
 * `evaluatedText`: those of its eval calls, those in the values of the names its calls reference
 * first, and those in its own values of names referenced before.
 */
export function evaluatedAssignments(): EvaluatedAssignments {
  const names = new Set<string>();
  const valuesByName = new Map<string, TextRange[]>();
  return (text, from, lines) => {
    const calls = partCalls(text, from, lines);
    for (const assignment of lines.assignments) {
      const values = valuesByName.get(assignment.name) ?? [];
      valuesByName.set(assignment.name, values);
      values.push(valueRange(assignment));
    }
    const referenced = [...referencedNames(calls.plain, calls.found, from).keys()];
    const added = referenced.filter((name) => !names.has(name));
    const ranges = [
      ...calls.found,
      ...lines.assignments.filter(({ name }) => names.has(name)).map(valueRange),
      ...added.flatMap((name) => valuesByName.get(name) ?? []),
    ];
    for (const name of added) {
      names.add(name);
    }
    return evaluatedIn(text, ranges);
  };
}

/** Where the value of an assignment is. */
const valueRange = ({ valueStart, valueEnd }: MakeAssignment): TextRange => ({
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

/** The text with each `$$` in `ranges` as the `$` that make's expansion leaves there. */
export function withExpandedEscapes(text: string, ranges: readonly TextRange[]): string {
  let expanded = text;
  for (const { start, end } of ranges) {
    const range = expanded.slice(start, end).replace(DOLLAR_RUN_RE, expandedRun);
    expanded = `${expanded.slice(0, start)}${range}${expanded.slice(end)}`;
  }
  return expanded;
}
