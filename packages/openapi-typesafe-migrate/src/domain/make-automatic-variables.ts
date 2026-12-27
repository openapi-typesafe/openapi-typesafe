import type { MakeAssignment, MakeRule } from "./make-line-types.js";
import { readMakeLines } from "./make-lines.js";
import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * The automatic variables of a Makefile's recipes as the guard of left names reads them (rounds
 * 23 and 24), on the rules that the make line reader reads (continued headers, `::`, a recipe
 * after `;`, order-only `|` lists, static pattern rules): `$@` is the rule's target, `$<` its
 * first prerequisite, `$^`, `$+`, `$?` and `$|` its prerequisites (merged over every rule of the
 * target, as GNU make merges them), `$*` the stem (of a pattern rule, or of a static pattern rule
 * `$(T): run-%:`), and the `F`/`D` forms the file part or the folder. A name written as a
 * reference (`gen: $(N)`, `$$(N)` with `.SECONDEXPANSION`) is read through the file's values.
 * Each variable is read as the value that holds the old name, where one does; a value that does
 * not hold it is left as written, so the guard reads the recipe as before.
 */

/** An automatic variable: `$@`, or `$(@F)` with its name and form. */
const AUTOMATIC_RE = /\$(?:([@<^+*?|])|[({]([@<^+*?|])([DF]?)[)}])/g;
const OLD_NAME_RE = new RegExp(`(?:^|/)${GENERATOR_COMMAND}(?![\\w-])`);
/** A reference to a variable in a name: `$(N)` or `${N}`. */
const REFERENCE_RE = /\$[({]([^()${}:=\s]+)[)}]/g;
/** `$$` in a rule header: make expands it a second time after `.SECONDEXPANSION:`. */
const SECOND_EXPANSION = ".SECONDEXPANSION";
const ESCAPED_DOLLAR = "$$";
/** How many times a name's references are expanded: values nest no deeper in real files. */
const MAX_EXPANSIONS = 8;
/** The separators of a rule header: `targets: pattern: prerequisites ; recipe`. */
const COLON = ":";
const SEMICOLON = ";";
const ASSIGN = "=";
const CONTINUATION_RE = /\\\n/g;
const BLANKS_RE = /\s+/;
const PATTERN = "%";
const PATH_SEPARATOR = "/";
const BLANK = " ";

/** The names of a rule as its recipe reads them. */
interface RuleNames {
  readonly start: number;
  readonly targets: readonly string[];
  readonly prerequisites: readonly string[];
  readonly staticPattern: string | undefined;
}

/** The value of each variable a file assigns (the last one), its references read in turn. */
function valueReader(text: string, assignments: readonly MakeAssignment[]) {
  const values = new Map(
    assignments.map(({ name, valueStart, valueEnd }) => [name, text.slice(valueStart, valueEnd)]),
  );
  const expand = (written: string, depth: number): string =>
    depth >= MAX_EXPANSIONS || !written.includes("$")
      ? written
      : written.replace(REFERENCE_RE, (_, name: string) =>
          expand(values.get(name) ?? "", depth + 1),
        );
  return (written: string): string[] =>
    expand(written, 0)
      .split(BLANKS_RE)
      .filter((word) => word !== "");
}

/** The stem a pattern matches in a name, or undefined. */
function stemOf(pattern: string, name: string): string | undefined {
  const at = pattern.indexOf(PATTERN);
  const prefix = pattern.slice(0, at);
  const suffix = pattern.slice(at + PATTERN.length);
  const isMatch =
    name.length > prefix.length + suffix.length && name.startsWith(prefix) && name.endsWith(suffix);
  return isMatch ? name.slice(prefix.length, name.length - suffix.length) : undefined;
}

/** The target pattern of a static pattern rule (`$(T): run-%: %.c`), or undefined. */
function staticPatternOf(header: string): string | undefined {
  const colon = header.indexOf(COLON);
  const restStart = header[colon + 1] === COLON ? colon + 2 : colon + 1;
  const semicolon = header.indexOf(SEMICOLON, restStart);
  const end = semicolon < 0 ? header.length : semicolon;
  const second = header.indexOf(COLON, restStart);
  if (colon < 0 || second < 0 || second >= end || header[second + 1] === ASSIGN) {
    return undefined;
  }
  const words = header.slice(restStart, second).trim().split(BLANKS_RE);
  const [pattern] = words;
  return words.length === 1 && pattern?.includes(PATTERN) === true ? pattern : undefined;
}

/** The rules of a text with their names read, and the prerequisites of each target merged. */
function readRules(text: string) {
  const lines = readMakeLines(text);
  const valuesOf = valueReader(text, lines.assignments);
  const isSecond = text.includes(SECOND_EXPANSION);
  const read = (word: string) => valuesOf(isSecond ? word.replaceAll(ESCAPED_DOLLAR, "$") : word);
  const merged = new Map<string, string[]>();
  const rules = lines.rules.map((rule: MakeRule): RuleNames => {
    const targets = rule.targets.flatMap(read);
    const prerequisites = rule.prerequisites.flatMap(read);
    for (const target of targets) {
      merged.set(target, [...(merged.get(target) ?? []), ...prerequisites]);
    }
    const header = text.slice(rule.start, rule.end).replace(CONTINUATION_RE, BLANK);
    const staticPattern = staticPatternOf(header);
    return { start: rule.start, targets, prerequisites, staticPattern };
  });
  return { rules, merged };
}

const pickOld = (values: readonly string[]) => values.find((value) => OLD_NAME_RE.test(value));

/** The stems of a rule: of its static pattern, or of its pattern targets against `names`. */
function stemsOf(rule: RuleNames, names: readonly string[]): string[] {
  if (rule.staticPattern !== undefined) {
    const pattern = rule.staticPattern;
    return rule.targets.flatMap((target) => stemOf(pattern, target) ?? []);
  }
  const patterns = rule.targets.filter((target) => target.includes(PATTERN));
  return patterns.flatMap((pattern) => names.flatMap((name) => stemOf(pattern, name) ?? []));
}

/** The value of each automatic variable of a rule, where one holds the old name. */
function ruleValues(
  rule: RuleNames,
  merged: ReadonlyMap<string, readonly string[]>,
  names: readonly string[],
): ReadonlyMap<string, string> {
  const all = rule.targets.flatMap((target) => merged.get(target) ?? []);
  const first = rule.prerequisites[0] ?? all[0];
  const list = all.join(BLANK);
  const hasOld = OLD_NAME_RE.test(list);
  const values: [string, string | undefined][] = [
    ["@", pickOld(rule.targets)],
    ["<", first !== undefined && OLD_NAME_RE.test(first) ? first : undefined],
    ...["^", "+", "?", "|"].map((key): [string, string | undefined] => [
      key,
      hasOld ? list : undefined,
    ]),
    ["*", pickOld(stemsOf(rule, names))],
  ];
  return new Map(values.flatMap(([key, value]) => (value === undefined ? [] : [[key, value]])));
}

/** The part of a value an `F` or `D` form takes: the file name or the folder. */
function formOf(value: string, form: string): string {
  const parts = value.split(BLANKS_RE).map((word) => {
    const at = word.lastIndexOf(PATH_SEPARATOR);
    if (form === "F") {
      return word.slice(at + 1);
    }
    return form === "D" ? (at < 0 ? "." : word.slice(0, at)) : word;
  });
  return parts.join(BLANK);
}

/**
 * Reads the automatic variables of the recipe lines of a Makefile (above): the reader gives a
 * recipe text at an offset with them read. The rules are read once; the recipes must be asked in
 * order of their offsets.
 */
export function automaticVariableReader(text: string): (offset: number, recipe: string) => string {
  const { rules, merged } = readRules(text);
  // A stem that holds the old name comes from a name that holds it: only those are matched.
  const names = rules
    .flatMap((rule) => [...rule.targets, ...rule.prerequisites])
    .filter((name) => name.includes(GENERATOR_COMMAND));
  let next = 0;
  let values: ReadonlyMap<string, string> = new Map();
  return (offset, recipe) => {
    for (; next < rules.length && (rules[next]?.start ?? 0) < offset; next += 1) {
      values = ruleValues(rules[next] as RuleNames, merged, names);
    }
    if (values.size === 0) {
      return recipe;
    }
    return recipe.replace(AUTOMATIC_RE, (whole, short?: string, long?: string, form = "") => {
      const value = values.get(short ?? long ?? "");
      return value === undefined ? whole : formOf(value, form);
    });
  };
}

/** The recipes a rule line holds after `;` (`gen: ; npx $@`), by offset and text. */
export function inlineRecipes(text: string): { offset: number; text: string }[] {
  return readMakeLines(text).rules.flatMap((rule) =>
    rule.recipes
      .filter(({ start }) => start > rule.start && start < rule.end)
      .map(({ start, end }) => ({ offset: start, text: text.slice(start, end) })),
  );
}
