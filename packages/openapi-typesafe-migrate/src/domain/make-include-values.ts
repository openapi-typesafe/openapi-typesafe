import { appendAll } from "./list-append.js";
import { type EvaluatedAssignments, evaluatedAssignments } from "./make-evaluations.js";
import type { MakefileText } from "./make-file-lines.js";
import {
  type MakeAssignment,
  type MakeConditional,
  type MakeInclude,
  type MakeLines,
  readMakeLinesInRule,
} from "./make-lines.js";
import { makeTargets } from "./make-rules.js";
import { referencedNames, type ValueText, valueTextsOf } from "./make-value-texts.js";
import type { MakeFile } from "./make-values.js";

/**
 * The values of the variables where make reads each `include` line of a Makefile. The joined
 * text grows as the includes are put in (make-includes.ts), so the reader reads each new part of
 * it once: a part starts at an include line, where a line starts, in the rule the part before
 * ends in (an include that names no file leaves the rule open, as make does), so the lines of
 * the text before an include are the lines read so far and the lines of the new part. A variable's
 * values are read from its own assignments and those of the variables they reference, with all
 * conditionals and unread includes, which is what make-values.ts gives that variable; reading
 * every variable again at each include would take time that grows with the square of the file.
 * The assignments of the text that `$(eval …)` reads are read with the part that adds them
 * (make-evaluations.ts), so an eval call does not make each include read the whole text again.
 * An assignment outside any conditional that sets a value whatever it was (`N = x`, not `+=`
 * or `?=`, and no `override` of the name before) replaces the history of its name: the
 * assignments, conditionals and includes before it change none of its values (make-chains.ts),
 * so a chain of files that each set `N` and include `$(N)` is read in linear time.
 */

/** The values where make reads a line, given the text before it; they hold until the next call. */
export type IncludeValues = (source: MakefileText) => ValueText;

const NO_TARGETS = makeTargets([]);
/** The operators whose assignment sets a value whatever the value was before. */
const REPLACING_OPERATORS: ReadonlySet<string> = new Set(["=", ":=", "::=", ":::=", "!="]);

/** The lines read so far of the growing text. */
interface ReadSoFar {
  upTo: number;
  isInRule: boolean;
  /** How many conditional blocks are open where the text read so far ends. */
  depth: number;
  readonly evaluated: EvaluatedAssignments;
  /** The assignments of each name, in order, from its last replacing one. */
  readonly byName: Map<string, MakeAssignment[]>;
  /** Where the last replacing assignment of each name starts. */
  readonly replacedAt: Map<string, number>;
  /** The names an `override` sets: a later plain assignment leaves their value. */
  readonly overridden: Set<string>;
  /**
   * The names that an assignment expands where make reads it (`D := $(R)`, `+=`, `!=`, eval
   * text): their history before a later replacing assignment still gives such a value.
   */
  readonly expandedEarly: Set<string>;
  readonly lines: { readonly conditionals: MakeConditional[]; readonly includes: MakeInclude[] };
}

/** Whether an assignment read where `read` ends sets its value whatever it was before. */
const isReplacing = (read: ReadSoFar, assignment: MakeAssignment): boolean =>
  read.depth === 0 &&
  REPLACING_OPERATORS.has(assignment.operator) &&
  assignment.targets === undefined &&
  !assignment.isEvaluated &&
  !assignment.isOverride &&
  !read.overridden.has(assignment.name) &&
  !read.expandedEarly.has(assignment.name);

/** The operators whose value make expands only where the variable is used. */
const DEFERRED_OPERATORS: ReadonlySet<string> = new Set(["=", "?="]);

/** Note the names an assignment expands where make reads it, not where they are used. */
function addExpandedEarly(read: ReadSoFar, assignment: MakeAssignment, text: string): void {
  if (DEFERRED_OPERATORS.has(assignment.operator) && !assignment.isEvaluated) {
    return;
  }
  for (const name of referencedNames(text.slice(assignment.valueStart, assignment.valueEnd))) {
    read.expandedEarly.add(name);
  }
}

/** Add an assignment of the file to the history of its name. */
function addOwnAssignment(read: ReadSoFar, assignment: MakeAssignment, text: string): void {
  const { name } = assignment;
  if (isReplacing(read, assignment)) {
    // Evaluated assignments start values of their own (make-values.ts), so they stay.
    const kept = (read.byName.get(name) ?? []).filter((one) => one.isEvaluated);
    read.byName.set(name, kept);
    read.replacedAt.set(name, assignment.start);
  }
  if (assignment.isOverride) {
    read.overridden.add(name);
  }
  addByName(read.byName, [assignment]);
  addExpandedEarly(read, assignment, text);
}

/** Add the assignments of a part in order, through its conditional blocks. */
function addOwnAssignments(read: ReadSoFar, lines: MakeLines, text: string): void {
  const events = [
    ...lines.conditionals.map((conditional) => ({ start: conditional.start, conditional })),
    ...lines.assignments.map((assignment) => ({ start: assignment.start, assignment })),
  ].sort((left, right) => left.start - right.start);
  for (const event of events) {
    if ("assignment" in event) {
      addOwnAssignment(read, event.assignment, text);
    } else if (event.conditional.kind === "if") {
      read.depth += 1;
    } else if (event.conditional.kind === "endif") {
      read.depth -= 1;
    }
  }
}

/** The items from the first that starts at `from` or after; `items` are in text order. */
function startingFrom<Item extends { readonly start: number }>(items: Item[], from: number) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((items[middle] as Item).start < from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return items.slice(low);
}

/** The names that `name` needs: it, and every name its assignments reference, however deep. */
function neededNames(name: string, read: ReadSoFar, text: string): ReadonlySet<string> {
  const needed = new Set([name]);
  for (const current of needed) {
    for (const assignment of read.byName.get(current) ?? []) {
      const value = text.slice(assignment.valueStart, assignment.valueEnd);
      for (const referenced of referencedNames(value)) {
        needed.add(referenced);
      }
    }
  }
  return needed;
}

/** The values of `name` and of the names it needs, read from the lines read so far. */
function neededValues(name: string, read: ReadSoFar, text: string): string | undefined {
  const needed = neededNames(name, read, text);
  const from = Math.min(...[...needed].map((one) => read.replacedAt.get(one) ?? 0));
  const file: MakeFile = {
    assignments: [...needed].flatMap((one) => read.byName.get(one) ?? []),
    conditionals: startingFrom(read.lines.conditionals, from),
    unreadIncludes: startingFrom(read.lines.includes, from),
    targets: NO_TARGETS,
  };
  return valueTextsOf(text, file)(name);
}

/** Add assignments to the lists of their names. */
function addByName(found: Map<string, MakeAssignment[]>, assignments: readonly MakeAssignment[]) {
  for (const assignment of assignments) {
    const ofName = found.get(assignment.name) ?? [];
    ofName.push(assignment);
    found.set(assignment.name, ofName);
  }
  return found;
}

/** Add the lines of the text from where the reader stopped. */
function readNewPart(read: ReadSoFar, { text, fileStarts }: MakefileText): void {
  const options = { from: read.upTo, fileStarts, startsInRule: read.isInRule };
  const { lines, endsInRule } = readMakeLinesInRule(text, options);
  read.isInRule = endsInRule;
  addOwnAssignments(read, lines, text);
  const evaluated = read.evaluated(text, read.upTo, lines);
  addByName(read.byName, evaluated);
  for (const assignment of evaluated) {
    addExpandedEarly(read, assignment, text);
  }
  appendAll(read.lines.conditionals, lines.conditionals);
  appendAll(read.lines.includes, lines.includes);
  read.upTo = text.length;
}

/** A reader of the values at each include line of one joined text, in order. */
export function includeValues(): IncludeValues {
  const read: ReadSoFar = {
    upTo: 0,
    isInRule: false,
    evaluated: evaluatedAssignments(),
    byName: new Map(),
    replacedAt: new Map(),
    overridden: new Set(),
    expandedEarly: new Set(),
    depth: 0,
    lines: { conditionals: [], includes: [] },
  };
  return (source) => {
    readNewPart(read, source);
    return (name) => neededValues(name, read, source.text);
  };
}
