import { blanked } from "./make-assignments.js";
import { expandedRange } from "./make-eval-escapes.js";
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
 * What one part of a Makefile adds to the evaluated text: its eval calls, nested ones too, and
 * the values it adds (see `evaluatedParts`). `expanded` holds the values that a reference
 * expands (not `value`), so make expands them before eval reads them.
 */
interface EvaluatedPart {
  readonly calls: readonly FunctionCall[];
  readonly values: readonly NamedValue[];
  readonly expanded: readonly NamedValue[];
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
  const names = new Map<string, boolean>();
  const valuesByName = new Map<string, NamedValue[]>();
  return (text, from, lines) => {
    const part = partCalls(text, from, lines);
    const own = lines.assignments.map(namedValue);
    for (const value of own) {
      const values = valuesByName.get(value.name) ?? [];
      valuesByName.set(value.name, values);
      values.push(value);
    }
    const inCalls = nestedCalls(text, part.found);
    const calls = [...part.found, ...inCalls];
    const referenced = referencedNames(part.plain, part.found, from);
    for (const [name, isExpanded] of referencedNames(text, inCalls, 0)) {
      referenced.set(name, (referenced.get(name) ?? false) || isExpanded);
    }
    const values = [
      ...own.filter(({ name }) => names.has(name)),
      ...[...referenced.keys()]
        .filter((name) => !names.has(name))
        .flatMap((name) => valuesByName.get(name) ?? []),
    ];
    for (const [name, isExpanded] of referenced) {
      names.set(name, (names.get(name) ?? false) || isExpanded);
    }
    const expanded = values.filter(({ name }) => names.get(name) === true);
    return { calls: [...calls, ...nestedCalls(text, expanded)], values, expanded };
  };
}

/** Eval text nested deeper than this is not read, as each level reads its text again. */
const MAX_EVAL_NESTING = 16;

/**
 * The eval calls inside evaluated text (`$$(eval gen: ; …)` in a template): make expands that
 * text before eval reads it, which turns `$$(eval` into a call that eval makes. Each level is
 * looked for in its text as the levels around it and its own expansion leave it, so `$$$$(eval`
 * is a call two levels in. A call the text writes as one (`$(eval`) is found with the text
 * around it. Round 7: such a call was never read, and its generator was silent, in rc.16 too.
 */
function nestedCalls(text: string, ranges: readonly TextRange[]): FunctionCall[] {
  const found: FunctionCall[] = [];
  let level = ranges.map((range) => ({ range, seen: text.slice(range.start, range.end) }));
  for (let depth = 0; depth < MAX_EVAL_NESTING && level.length > 0; depth++) {
    level = level.flatMap(({ range, seen }) => {
      const written = new Set(functionArguments(seen, EVAL).map(({ start }) => start));
      const expanded = expandedRange(seen);
      const calls = functionArguments(expanded, EVAL).filter(({ start }) => !written.has(start));
      found.push(...calls.map((call) => shiftedCall(call, range.start)));
      return calls.map((call) => ({
        range: shiftedCall(call, range.start),
        seen: expanded.slice(call.start, call.end),
      }));
    });
  }
  return found;
}

/** A call found in a slice of the text, placed where the slice starts. */
const shiftedCall = ({ start, end, call }: FunctionCall, offset: number): FunctionCall => ({
  start: start + offset,
  end: end + offset,
  call: { start: call.start + offset, end: call.end + offset },
});

/** The evaluated text of a Makefile, read whole as one part. */
export function evaluatedText(text: string, lines: MakeLines): EvaluatedText {
  const { calls, values, expanded: expandedValues } = evaluatedParts()(text, 0, lines);
  const read = [...calls, ...values].map(({ start, end }) =>
    readMakeLines(text, { from: start, to: end, isEvaluated: true }),
  );
  return {
    calls,
    lines: {
      assignments: read.flatMap(({ assignments }) => assignments),
      hidden: read.flatMap(({ hidden }) => hidden),
    },
    // An outer range first: make expands the text around a nested call before the call's own.
    expanded: [...calls, ...expandedValues]
      .map(({ start, end }) => ({ start, end }))
      .sort((left, right) => left.start - right.start || right.end - left.end),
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
