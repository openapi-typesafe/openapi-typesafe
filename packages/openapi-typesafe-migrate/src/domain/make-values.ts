import {
  appliedAll,
  appliedChain,
  COMMAND_LINE_VALUE,
  COMPUTED_CHAIN,
  endsWith,
  type IndexedAssignment,
  type MakeAlternatives,
  type MakeChain,
  type MakeState,
  UNSET_CHAIN,
  UNSET_VALUE,
  uniqueChains,
} from "./make-chains.js";
import { DependentValues } from "./make-dependent-values.js";
import type { IncludeCycle } from "./make-include-cycles.js";
import type { MakeAssignment, MakeConditional } from "./make-lines.js";
import { isPatternTarget, type MakeTargets, ruleTargetName, targetMatches } from "./make-rules.js";
import { TargetAssignments } from "./make-target-assignments.js";
import { type MakePlace, MakeValueHistory } from "./make-value-history.js";

/**
 * The values of the variables of a Makefile, as make builds them. Make reads the whole file
 * before it runs a recipe, in order: `=`, `:=` and `!=` set a value, `+=` appends text to the one
 * the variable has, `?=` sets one only when the variable has none (the environment may give it
 * one), and a plain assignment leaves a value that `override` or the command line set. So
 * `G := npx` and `G += openapi-typescript` are one value, `npx openapi-typescript`. Only the
 * branches of a conditional (`ifeq … else … endif`) and values from outside the file give a
 * variable alternatives. An assignment for some targets (`gen: G += -it`) changes the value in
 * their recipes, and in those of the prerequisites make builds for them. An `include` of a file
 * the tool cannot read, and text that `$(eval …)` reads, may set a variable to any value.
 */

/** What make has read of a file: the history of values, each assignment's place, the endings. */
interface ReadFile {
  readonly history: MakeValueHistory;
  readonly places: ReadonlyMap<number, MakePlace>;
  readonly endings: Map<number, MakeChain[]>;
  readonly conditional: ReadonlySet<number>;
}

type MakeEvent =
  | { readonly start: number; readonly conditional: MakeConditional }
  | { readonly start: number; readonly index: number }
  | { readonly start: number; readonly include: true }
  | { readonly start: number; readonly cycle: IncludeCycle };

/**
 * Apply an assignment for all targets to the history. One for some targets leaves it, and so
 * does one that `$(eval …)` reads: its text starts a value of its own, read where make expands
 * the call.
 */
function applyAssignment(
  history: MakeValueHistory,
  { assignment, index, place }: { assignment: MakeAssignment; index: number; place: MakePlace },
  endings: Map<number, MakeChain[]>,
): void {
  if (assignment.isEvaluated) {
    const applied = appliedChain(UNSET_CHAIN, assignment, index);
    endings.set(
      index,
      applied.filter((chain) => endsWith(chain, index)),
    );
    // Where make reads the call (here for a call on a line of its own, later in a recipe), the
    // variable may get a value the tool does not follow: a later `+=` appends to either.
    const before = history.valuesAt(assignment.name, place);
    history.set(assignment.name, uniqueChains([...before, COMPUTED_CHAIN]));
    return;
  }
  if (assignment.targets !== undefined) {
    return;
  }
  const list = [{ assignment, index, isConditional: false }];
  const values = appliedAll(history.valuesAt(assignment.name, place), list, endings);
  history.set(assignment.name, values);
}

/** The assignments, conditional directives and unread includes of a file, in make's order. */
const fileEvents = (file: MakeFile): MakeEvent[] =>
  [
    ...file.conditionals.map((conditional) => ({ start: conditional.start, conditional })),
    ...file.assignments.map((assignment, index) => ({ start: assignment.start, index })),
    ...file.unreadIncludes.map(({ start }) => ({ start, include: true as const })),
    ...(file.cycles ?? []).map((cycle) => ({ start: cycle.start, cycle })),
  ].sort((left, right) => left.start - right.start);

/**
 * Make the variables `names` uncertain from now on: each keeps a value the tool does not follow
 * besides its own, also after a later assignment (an include cycle, make-include-cycles.ts).
 */
function addUncertain(
  history: MakeValueHistory,
  names: Iterable<string>,
  uncertain: Set<string>,
): void {
  for (const name of names) {
    uncertain.add(name);
    const now = history.valuesAt(name, history.place());
    history.set(name, uniqueChains([...now, COMPUTED_CHAIN]));
  }
}

/** Read the assignments for all targets in order, through the conditional blocks. */
function readFile(file: MakeFile, initial: MakeState): ReadFile {
  const history = new MakeValueHistory(initial);
  const places = new Map<number, MakePlace>();
  const endings = new Map<number, MakeChain[]>();
  const conditional = new Set<number>();
  const uncertain = new Set<string>();
  for (const event of fileEvents(file)) {
    if ("conditional" in event) {
      history.addConditional(event.conditional);
    } else if ("include" in event) {
      history.addUnreadInclude();
    } else if ("cycle" in event) {
      addUncertain(history, event.cycle.names, uncertain);
    } else {
      const { index } = event;
      const place = history.place();
      places.set(index, place);
      if (history.isConditional) {
        conditional.add(index);
      }
      const assignment = file.assignments[index] as MakeAssignment;
      applyAssignment(history, { assignment, index, place }, endings);
      addUncertain(
        history,
        [assignment.name].filter((name) => uncertain.has(name)),
        uncertain,
      );
    }
  }
  history.closeAll();
  return { history, places, endings, conditional };
}

/** The values of the variables of a Makefile. */
export interface MakeValues {
  /** The values a variable has after make read the file, outside the recipes of a target. */
  readonly final: (name: string) => MakeAlternatives;
  /** The values a variable has where make reads the assignment at `index`. */
  readonly before: (index: number, name: string) => MakeAlternatives;
  /** The values in the recipes of `targets`, with the assignments for them. */
  readonly inTargets: (targets: readonly string[], name: string) => MakeAlternatives;
  /** The values that the assignment at `index` makes, which end with its own text. */
  readonly ending: (index: number) => readonly MakeChain[];
}

/** What the values of a Makefile are read from. */
export interface MakeFile {
  readonly assignments: readonly MakeAssignment[];
  readonly conditionals: readonly MakeConditional[];
  /** The `include` lines whose files the tool cannot read. */
  readonly unreadIncludes: readonly { readonly start: number }[];
  /** The include cycles that make follows: their variables are uncertain from there on. */
  readonly cycles?: readonly IncludeCycle[];
  readonly targets: MakeTargets;
}

/** The values of a variable in the recipes of one target. */
type TargetValues = (target: string, name: string) => MakeAlternatives;

/**
 * The assignments of `name` for `target`, without the private ones for a target it is built
 * for. One whose targets may name it (`$(TARGETS): G = x`) may set the value or not.
 */
function assignmentsFor(
  ofName: readonly IndexedAssignment[],
  target: string,
  isInherited: boolean,
): IndexedAssignment[] {
  return ofName.flatMap((entry) => {
    const { assignment } = entry;
    const isSkipped = assignment.isEvaluated || (isInherited && assignment.isPrivate);
    if (isSkipped) {
      return [];
    }
    const matches = (assignment.targets ?? []).map((written) =>
      targetMatches(written, ruleTargetName(target), isPatternTarget(target)),
    );
    const isSure = matches.includes("always");
    const isApplied = isSure || matches.includes("maybe");
    return isApplied ? [{ ...entry, isConditional: entry.isConditional || !isSure }] : [];
  });
}

/**
 * The values in the recipes of a target: the file's, then its own assignments for it; or, when
 * make builds it for a target that needs it, that target's assignments before its own, except
 * the private ones.
 */
function targetValues(file: MakeFile, read: ReadFile, final: (name: string) => MakeAlternatives) {
  // Only an assignment for some targets applies in their recipes, so only those are looked up.
  const byName = new Map<string, TargetAssignments>();
  file.assignments.forEach((assignment, index) => {
    if (assignment.targets !== undefined) {
      const entry = { assignment, index, isConditional: read.conditional.has(index) };
      const ofName = byName.get(assignment.name) ?? new TargetAssignments();
      byName.set(assignment.name, ofName);
      ofName.add(entry);
    }
  });
  const inTarget: TargetValues = (target, name) => {
    const ofName = byName.get(name);
    if (ofName === undefined) {
      // No assignment for some targets sets the name: its value is the file's in every recipe,
      // so the targets that need this one are not looked up.
      return uniqueChains(appliedAll(final(name), [], read.endings));
    }
    const own = assignmentsFor(ofName.candidates(target), target, false);
    // A dependent with no assignment of its own for the name gives what `own` gives.
    const { lists, isMany } = dependentsOf(name, ofName).of(target);
    const inherited = [...lists.values()].map((its) => [...its, ...own]);
    const values = [own, ...inherited].flatMap((list) =>
      appliedAll(final(name), list, read.endings),
    );
    // Too many dependents with values of their own: the value is not worked out.
    return uniqueChains(isMany ? [...values, COMPUTED_CHAIN] : values);
  };
  const dependents = new Map<string, DependentValues<IndexedAssignment>>();
  const dependentsOf = (name: string, ofName: TargetAssignments) => {
    const known = dependents.get(name) ?? dependentValues(file.targets, ofName);
    dependents.set(name, known);
    return known;
  };
  return inTarget;
}

/** The target-specific lists that the dependents of each target give one name. */
function dependentValues(targets: MakeTargets, ofName: TargetAssignments) {
  return new DependentValues<IndexedAssignment>({
    needing: targets.needing,
    anyNeeding: targets.anyNeeding(),
    listOf: (dependent) => assignmentsFor(ofName.candidates(dependent), dependent, true),
    keyOf: (list) => list.map(({ index, isConditional }) => `${index}:${isConditional}`).join(),
  });
}

/** The values of `name` where make reads the assignment at `index`. */
function valuesBefore(read: ReadFile, index: number, name: string): MakeAlternatives {
  const place = read.places.get(index);
  return place === undefined ? UNSET_VALUE : read.history.valuesAt(name, place);
}

/** The values of the variables of a Makefile; `initial` gives values the file starts with. */
export function makeValues(file: MakeFile, initial: MakeState = new Map()): MakeValues {
  const read = readFile(file, initial);
  const evaluated = new Set(
    file.assignments.filter((one) => one.isEvaluated).map(({ name }) => name),
  );
  // A variable that evaluated text sets may have that value anywhere: make reads the text where
  // it expands the call, which can be in a recipe, after the whole file.
  const withEvaluated = (name: string, values: MakeAlternatives): MakeAlternatives =>
    evaluated.has(name) ? uniqueChains([...values, COMPUTED_CHAIN]) : values;
  const final = (name: string): MakeAlternatives =>
    withEvaluated(name, read.history.finalValues(name));
  const inTarget = targetValues(file, read, final);
  // Each assignment for some targets is read once in their recipes, so its endings are known.
  for (const assignment of file.assignments) {
    for (const target of assignment.targets ?? []) {
      inTarget(target, assignment.name);
    }
  }
  return {
    final,
    before: (index, name) => withEvaluated(name, valuesBefore(read, index, name)),
    inTargets: (targets, name) => uniqueChains(targets.flatMap((target) => inTarget(target, name))),
    ending: (index) => read.endings.get(index) ?? [],
  };
}

/**
 * Whether the file sets `name` by `override` in place of a value that a sub-make gets on its
 * command line, in every branch, so text the command line appends to it (`GEN+=-it`) is lost.
 * An override for some targets only leaves the value in the others.
 */
export function replacesCommandLine(file: MakeFile, name: string): boolean {
  const overrides = file.assignments.filter(
    (assignment) => assignment.name === name && assignment.isOverride,
  );
  if (overrides.length === 0 || overrides.some(({ targets }) => targets !== undefined)) {
    return false;
  }
  const values = makeValues(file, new Map([[name, COMMAND_LINE_VALUE]])).final(name);
  return values.every(({ segments }) => segments.every(({ kind }) => kind !== "command-line"));
}
