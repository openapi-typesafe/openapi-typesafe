import { appendAll } from "./list-append.js";
import { blanked } from "./make-assignments.js";
import { EVAL, type FunctionCall, functionArguments } from "./make-expansions.js";
import type { TextRange } from "./make-line-text.js";
import { type MakeAssignment, type MakeLines, readMakeLines } from "./make-lines.js";
import { ownLineEvals } from "./make-own-line-evals.js";
import { evaluatedMakeText } from "./make-scripts/evaluated-text.js";
import { type DerivedText, sourceEnd, sourceOffset } from "./source/source-map.js";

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
  /** The texts that eval reads as Makefile lines: call arguments and the values they expand. */
  readonly read: readonly TextRange[];
  /** The arguments of eval calls nested deeper than the tool reads. */
  readonly unread: readonly TextRange[];
}

/** The value of an assignment, with the name it is the value of. */
interface NamedValue extends TextRange {
  readonly name: string;
}

/**
 * What one part of a Makefile adds to the evaluated text: its eval calls, nested ones too, and
 * the values it adds (see `evaluatedParts`). `expanded` holds the text that make expands before
 * eval reads it: the arguments of calls, and the values that a reference expands (not `value`).
 */
interface EvaluatedPart {
  readonly calls: readonly FunctionCall[];
  readonly values: readonly NamedValue[];
  readonly expanded: readonly TextRange[];
  readonly unread: readonly TextRange[];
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
  const keep = (own: readonly NamedValue[]): void => {
    for (const value of own) {
      const values = valuesByName.get(value.name) ?? [];
      valuesByName.set(value.name, values);
      values.push(value);
    }
  };
  return (text, from, lines) => {
    const part = partCalls(text, from, lines);
    const own = lines.assignments.map(namedValue);
    keep(own);
    // The names of nested calls are in the text of the calls around them, so they are read here.
    const referenced = referencedNames(part.plain, part.found, from);
    const values = [
      ...own.filter(({ name }) => names.has(name)),
      ...[...referenced.keys()]
        .filter((name) => !names.has(name))
        .flatMap((name) => valuesByName.get(name) ?? []),
    ];
    for (const [name, isExpanded] of referenced) {
      names.set(name, (names.get(name) ?? false) || isExpanded);
    }
    appendAll(values, definedValues(text, [...part.found, ...values], { names, keep }));
    const expandedValues = values.filter(({ name }) => names.get(name) === true);
    const nested = nestedCalls(text, [...part.found, ...expandedValues]);
    return {
      calls: [...part.found, ...nested.calls],
      values,
      expanded: [...part.found, ...expandedValues, ...nested.expanded],
      unread: nested.unread,
    };
  };
}

/** Eval text nested deeper than this is not read, as each level reads its text again. */
const MAX_EVAL_NESTING = 16;

/**
 * The values of the variables that evaluated text defines and a call references, read as one the
 * file defines (`define U` in a template: `$(eval $(T))`, then `$(eval $(U))`), however deep.
 * `keep` adds each defined value to those a later part may reference.
 */
function definedValues(
  text: string,
  evaluated: readonly TextRange[],
  known: {
    readonly names: ReadonlyMap<string, boolean>;
    readonly keep: (own: NamedValue[]) => void;
  },
): NamedValue[] {
  const found: NamedValue[] = [];
  let added = evaluated;
  for (let depth = 0; depth < MAX_EVAL_NESTING && added.length > 0; depth++) {
    const lines = readRanges(text, added, new Set()).flatMap(({ assignments }) => assignments);
    const defined = lines.map(namedValue);
    known.keep(defined);
    const read = defined.filter(({ name }) => known.names.has(name));
    appendAll(found, read);
    added = read;
  }
  return found;
}

/**
 * Eval calls in evaluated text, those whose argument make expands before eval reads it, and the
 * arguments of the calls nested deeper than the tool reads (their text is not read: a step).
 */
interface NestedCalls {
  readonly calls: FunctionCall[];
  readonly expanded: FunctionCall[];
  readonly unread: TextRange[];
}

/**
 * Evaluated text at one level: where it is, how many times make has expanded it when the level
 * reads it, and whether make expands it again (a call that eval makes while it reads the text
 * around it).
 */
interface EvalLevel {
  readonly range: TextRange;
  readonly expansions: number;
  readonly isExpanded: boolean;
}

/**
 * The eval calls inside evaluated text. Make expands eval text before eval reads it: a call the
 * text writes (`$(eval …)`) runs during that expansion, with its argument expanded with the
 * text, and `$$(eval …)` becomes a call that eval makes while it reads the text, which expands
 * its argument once more. Each level is looked for in its text as make leaves it
 * (evaluated-text.ts), so `$$$$(eval` is a call two levels in. Round 7: no such call was read,
 * and its generator was silent, in rc.16 too. Each level copies its text once, so the levels
 * stop at MAX_EVAL_NESTING, and the calls past it are unread.
 */
function nestedCalls(text: string, ranges: readonly TextRange[]): NestedCalls {
  const found: NestedCalls = { calls: [], expanded: [], unread: [] };
  let level: EvalLevel[] = ranges.map((range) => ({ range, expansions: 0, isExpanded: true }));
  for (let depth = 0; depth < MAX_EVAL_NESTING && level.length > 0; depth++) {
    level = level.flatMap((outer) => innerLevels(text, outer, found));
  }
  // The texts of the last level are read; the eval calls in them are not.
  const past: NestedCalls = { calls: [], expanded: [], unread: [] };
  appendAll(
    found.unread,
    level.flatMap((outer) => innerLevels(text, outer, past)).map(({ range }) => range),
  );
  return found;
}

/** The text of `range` as `expansions` expansions of make leave it, with its map. */
const levelText = (text: string, range: TextRange, expansions: number) =>
  evaluatedMakeText(text, range, {
    starts: Array.from({ length: expansions }, () => range.start),
    ends: Array.from({ length: expansions }, () => range.end),
  });

/** The eval calls in a derived text, placed in the Source by its map. */
function placedCalls(derived: DerivedText): FunctionCall[] {
  const place = ({ start, end }: TextRange): TextRange => ({
    start: sourceOffset(derived.map, start),
    end: sourceEnd(derived.map, end),
  });
  return functionArguments(derived.text, EVAL).map((call) => ({
    ...place(call),
    call: place(call.call),
  }));
}

/** The levels of the eval calls in one level's text, added to `found`. */
function innerLevels(text: string, outer: EvalLevel, found: NestedCalls): EvalLevel[] {
  const { range, expansions, isExpanded } = outer;
  const own = expansions + (isExpanded ? 1 : 0);
  const written = new Set(
    isExpanded ? placedCalls(levelText(text, range, expansions)).map(({ start }) => start) : [],
  );
  return placedCalls(levelText(text, range, own)).map((placed) => {
    // A written call ran during this level's expansion: its text is already expanded.
    const isCallExpanded = !written.has(placed.start);
    found.calls.push(placed);
    if (isCallExpanded) {
      found.expanded.push(placed);
    }
    return { range: placed, expansions: own, isExpanded: isCallExpanded };
  });
}

/** The evaluated text of a Makefile, read whole as one part. */
export function evaluatedText(text: string, lines: MakeLines): EvaluatedText {
  const { calls, values, expanded, unread } = evaluatedParts()(text, 0, lines);
  const ranges = [...calls, ...values].map(({ start, end }) => ({ start, end }));
  const read = readRanges(text, ranges, ownLineStarts(text, calls, lines));
  return {
    calls,
    lines: {
      assignments: read.flatMap(({ assignments }) => assignments),
      hidden: read.flatMap(({ hidden }) => hidden),
    },
    expanded: expanded.map(({ start, end }) => ({ start, end })),
    read: ranges,
    unread,
  };
}

/** Where the eval calls start that are plain lines of their own (make-own-line-evals.ts). */
const ownLineStarts = (text: string, calls: readonly FunctionCall[], lines: MakeLines) =>
  new Set(calls.filter(ownLineEvals(text, lines, calls)).map(({ start }) => start));

/**
 * The Makefile lines in the text ranges, read as evaluated text, but those of a call that is a
 * plain line of its own (`own`), which make reads in order.
 */
const readRanges = (text: string, ranges: readonly TextRange[], own: ReadonlySet<number>) =>
  ranges.map(({ start, end }) =>
    readMakeLines(text, { from: start, to: end, isEvaluated: !own.has(start) }),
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
    const own = ownLineStarts(text, calls, lines);
    return readRanges(text, [...calls, ...values], own).flatMap(({ assignments }) => assignments);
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
