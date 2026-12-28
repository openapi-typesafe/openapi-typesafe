import { appendAll } from "./list-append.js";
import type { TextRange } from "./make-line-text.js";
import type { MakeRule } from "./make-line-types.js";
import { readMakeLines } from "./make-lines.js";
import { type ReferencedNames, referencedNames } from "./make-referenced-names.js";
import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * The variables whose values may name a rule's target or prerequisite (rounds 24 and 25):
 * `N = openapi-typescript`, `gen: $(N)`. Renaming such a value renames a file make looks for:
 * `$(N):` would follow, a literal `openapi-typescript:` rule would not, and a recipe's `$<`
 * would run the new name with the old flags. The rename is atomic only with every place that
 * names the target, which the tool does not prove, so an edit in such a value becomes a step at
 * the value (make-header-findings.ts).
 *
 * The names are read over the whole Makefile make reads (its includes joined in), by the make
 * reference reader (make-referenced-names.ts): any reference in a rule header (substitution
 * references, function arguments, `$$(N)` after `.SECONDEXPANSION`), any reference in the text
 * of a `$(eval …)` (which may define rules), and then every variable that the values of those
 * reference (`M = $(N)`, `gen: $(M)`), to the end. A computed name (`$($(X))`) in any of them
 * may be any variable, so then every value that names the generator is one.
 */
export interface HeaderNames {
  readonly names: ReadonlySet<string>;
  /** Whether a header reference's name is computed, so any variable may be named. */
  readonly isAny: boolean;
  /**
   * The variables whose value keeps the old name for this reason, and those whose values
   * reference them (`N = openapi-typescript`, `M = $(N) x`).
   */
  readonly kept: ReadonlySet<string>;
  /**
   * The kept names and every variable joined to them by a value or a recipe line that runs
   * one (round 25 fix): a line that runs a kept name keeps its old flags, so every value it
   * reads keeps its text too, and every other line that reads such a value keeps its flags, to
   * the end. Without this, `$(GEN) $< -it` in a rule whose header names a kept value ran the
   * renamed `GEN` with `-it`. One walk over the graph of names and lines, so linear.
   */
  readonly frozen: ReadonlySet<string>;
}

/** make's automatic variables: in a recipe they give the rule's own targets and prerequisites. */
const AUTOMATIC_NAMES: ReadonlySet<string> = new Set(["@", "<", "^", "+", "?", "|", "*", "%"]);

/** Whether a referenced name is an automatic variable (`$<`, `$(@D)`). */
export const isAutomaticName = (name: string): boolean => AUTOMATIC_NAMES.has(name[0] ?? "");

/** How deep evaluated text is read: `$(eval $(eval …))` deeper than this gives any name. */
const MAX_EVAL_DEPTH = 16;
const BLANK = " ";

/** Adds what `from` references to `into`; true when it holds a computed name. */
function merge(into: Set<string>, from: ReferencedNames): boolean {
  for (const name of from.names) {
    into.add(name);
  }
  return from.isComputed;
}

/** The names the rule headers of a makefile text reference; true for a computed name. */
function ruleHeaderNames(text: string, names: Set<string>, isDoubled: boolean): boolean {
  let isAny = false;
  for (const rule of readMakeLines(text).rules) {
    for (const word of [...rule.targets, ...rule.prerequisites]) {
      isAny = merge(names, referencedNames(word, isDoubled)) || isAny;
    }
  }
  return isAny;
}

/**
 * A makefile text with its recipes and assignment values blanked: what is left may expand to
 * rule headers. A recipe runs later and a value is a value, so neither names a target.
 */
function outsideRecipes(text: string): string {
  const lines = readMakeLines(text);
  const ranges = [
    ...lines.rules.flatMap(({ recipes }) => recipes),
    ...lines.assignments.map(({ valueStart, valueEnd }) => ({ start: valueStart, end: valueEnd })),
  ];
  const pieces: string[] = [];
  let at = 0;
  for (const { start, end } of ranges.sort((left, right) => left.start - right.start)) {
    const from = Math.max(start, at);
    pieces.push(text.slice(at, from), BLANK.repeat(Math.max(end - from, 0)));
    at = Math.max(end, at);
  }
  pieces.push(text.slice(at));
  return pieces.join("");
}

/** Whether a rule header of a makefile text names the generator as written. */
const namesGeneratorInHeader = (text: string): boolean =>
  readMakeLines(text).rules.some((rule) =>
    [...rule.targets, ...rule.prerequisites].some((word) => word.includes(GENERATOR_COMMAND)),
  );

/** What the eval texts of a Makefile give: header names, and the variables eval reads. */
interface EvaluatedNames {
  readonly isAny: boolean;
  /** The variables whose values eval reads as makefile text (templates). */
  readonly templates: ReadonlySet<string>;
}

/**
 * The header names of the texts `$(eval …)` reads: make expands a body, then reads it as
 * makefile text, so the rule headers in it count, and so do those in the values of the
 * variables it expands there (a template `define TPL` that `$(eval $(call TPL,a))` reads), each
 * value once; a variable whose value writes the generator in a header is one itself. A recipe
 * or an assignment there (`GEN := npx …`) names no target.
 */
function evaluatedNames(
  text: string,
  values: ReadonlyMap<string, string[]>,
  names: Set<string>,
): EvaluatedNames {
  let isAny = false;
  const templates = new Set<string>();
  const pending = referencedNames(text).evaluated.map((body) => ({ body, depth: 1 }));
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    // Text nested deeper than real Makefiles nest is not read: any variable may name a target.
    if (next.depth > MAX_EVAL_DEPTH) {
      return { isAny: true, templates };
    }
    const { body, depth } = next;
    isAny = ruleHeaderNames(body, names, true) || isAny;
    const found = referencedNames(outsideRecipes(body), true);
    isAny = found.isComputed || isAny;
    const deeper = (inner: string) => ({ body: inner, depth: depth + 1 });
    appendAll(pending, found.evaluated.map(deeper));
    for (const name of [...found.names].filter((one) => !templates.has(one))) {
      templates.add(name);
      const given = values.get(name) ?? [];
      if (given.some(namesGeneratorInHeader)) {
        names.add(name);
      }
      appendAll(pending, given.map(deeper));
    }
  }
  return { isAny, templates };
}

/** The values each variable of a Makefile is given, by its name. */
function valuesByName(text: string): Map<string, string[]> {
  const values = new Map<string, string[]>();
  for (const { name, valueStart, valueEnd } of readMakeLines(text).assignments) {
    const given = values.get(name) ?? [];
    given.push(text.slice(valueStart, valueEnd));
    values.set(name, given);
  }
  return values;
}

/** The variables the values of each name reference, and those that reference each name. */
interface ValueGraph {
  readonly references: ReadonlyMap<string, ReadonlySet<string>>;
  readonly users: ReadonlyMap<string, readonly string[]>;
}

/** Adds `item` to the list of `key` in `map`. */
function addTo<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key) ?? [];
  list.push(item);
  map.set(key, list);
}

/**
 * The graph of the variables' values. A template that eval reads is read as eval reads it:
 * `$$(N)` there is a reference once the call is expanded.
 */
function valueGraph(values: ReadonlyMap<string, string[]>, templates: ReadonlySet<string>) {
  const references = new Map<string, Set<string>>();
  const users = new Map<string, string[]>();
  for (const [name, given] of values) {
    const isTemplate = templates.has(name);
    const used = new Set(given.flatMap((value) => [...referencedNames(value, isTemplate).names]));
    references.set(name, used);
    for (const one of used) {
      addTo(users, one, name);
    }
  }
  return { references, users } satisfies ValueGraph;
}

/** The kept names (above): header values that name the generator, and what references them. */
function keptNames(
  values: ReadonlyMap<string, string[]>,
  graph: ValueGraph,
  header: { readonly names: ReadonlySet<string>; readonly isAny: boolean },
): Set<string> {
  const kept = new Set<string>();
  for (const [name, given] of values) {
    const isHeader = header.isAny || header.names.has(name);
    if (isHeader && given.some((value) => value.includes(GENERATOR_COMMAND))) {
      kept.add(name);
    }
  }
  const pending = [...kept];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    for (const user of graph.users.get(name) ?? []) {
      if (!kept.has(user)) {
        kept.add(user);
        pending.push(user);
      }
    }
  }
  return kept;
}

/** One recipe line: the variables it references, and whether it reads automatic variables. */
export interface RecipeLine extends TextRange {
  readonly names: ReadonlySet<string>;
  /** Whether the line reads `$<`, `$@` or another automatic variable of a kept header. */
  readonly isKeptHeaderRun: boolean;
}

/** Whether a rule's header references a kept name, or a computed name while some are kept. */
function isKeptHeader(rule: MakeRule, kept: ReadonlySet<string>): boolean {
  if (kept.size === 0) {
    return false;
  }
  return [...rule.targets, ...rule.prerequisites].some((word) => {
    const found = referencedNames(word, true);
    return found.isComputed || [...found.names].some((name) => kept.has(name));
  });
}

/** The recipe lines of a makefile text, each with what it reads (above). */
export function recipeLines(text: string, kept: ReadonlySet<string>): RecipeLine[] {
  return readMakeLines(text).rules.flatMap((rule) => {
    const isKept = isKeptHeader(rule, kept);
    return rule.recipes.map(({ start, end }) => {
      const all = [...referencedNames(text.slice(start, end)).names];
      const names = new Set(all.filter((name) => !isAutomaticName(name)));
      return { start, end, names, isKeptHeaderRun: isKept && all.some(isAutomaticName) };
    });
  });
}

/** The recipe lines that reference each name, by the name. */
function linesByName(lines: readonly RecipeLine[]): Map<string, RecipeLine[]> {
  const byName = new Map<string, RecipeLine[]>();
  for (const line of lines) {
    for (const name of line.names) {
      addTo(byName, name, line);
    }
  }
  return byName;
}

/** The frozen names (above): one walk from the kept names over values and recipe lines. */
function frozenNames(text: string, graph: ValueGraph, kept: ReadonlySet<string>): Set<string> {
  const frozen = new Set(kept);
  if (kept.size === 0) {
    return frozen;
  }
  const lines = recipeLines(text, kept);
  const byName = linesByName(lines);
  const seen = new Set<RecipeLine>();
  const pending = [...kept];
  const add = (name: string) => {
    if (!frozen.has(name)) {
      frozen.add(name);
      pending.push(name);
    }
  };
  const visit = (line: RecipeLine) => {
    if (!seen.has(line)) {
      seen.add(line);
      line.names.forEach(add);
    }
  };
  lines.filter(({ isKeptHeaderRun }) => isKeptHeaderRun).forEach(visit);
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    graph.references.get(name)?.forEach(add);
    graph.users.get(name)?.forEach(add);
    byName.get(name)?.forEach(visit);
  }
  return frozen;
}

/** The header names of the Makefile text `text`, its includes joined in (above). */
export function headerNames(text: string): HeaderNames {
  const names = new Set<string>();
  const values = valuesByName(text);
  let isAny = ruleHeaderNames(text, names, true);
  const evaluated = evaluatedNames(text, values, names);
  isAny = evaluated.isAny || isAny;
  const pending = [...names];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    for (const value of values.get(name) ?? []) {
      const found = referencedNames(value);
      isAny = found.isComputed || isAny;
      const added = [...found.names].filter((next) => !names.has(next));
      merge(names, found);
      appendAll(pending, added);
    }
  }
  const graph = valueGraph(values, evaluated.templates);
  const kept = keptNames(values, graph, { names, isAny });
  return { names, isAny, kept, frozen: frozenNames(text, graph, kept) };
}
