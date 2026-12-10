import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * The automatic variables of a Makefile's recipes as the guard of left names reads them (round
 * 23): `$@` is the rule's target, `$<` its first prerequisite, `$^` and `$+` all of them, `$*`
 * the stem a pattern rule matched (`run-%` built as `run-openapi-typescript`), and the `F` forms
 * (`$(@F)`) the file part. Each is read as the value that holds the old name, where one does:
 * `openapi-typescript:` with `npx $@ a.yaml` runs the old name. A value that does not hold it is
 * left as written, so the guard reads the recipe as before.
 */

/** A rule's header line: its targets, and its prerequisites before an order-only `|` or `;`. */
const RULE_HEADER_RE = /^([^\s#:=][^:=]*):(?!:*=)([^;|#]*)/;
/** An automatic variable: `$@`, or `$(@F)` with its name and form. */
const AUTOMATIC_RE = /\$(?:([@<^+*])|[({]([@<^+*])([DF]?)[)}])/g;
const OLD_NAME_RE = new RegExp(`(?:^|/)${GENERATOR_COMMAND}(?![\\w-])`);
const BLANKS_RE = /\s+/;
const PATTERN = "%";
const PATH_SEPARATOR = "/";
const NEWLINE = "\n";
const RECIPE_PREFIX = "\t";
const COMMENT_MARK = "#";
const BLANK = " ";

/** A rule as its recipes' automatic variables read it. */
interface RuleNames {
  readonly start: number;
  readonly targets: readonly string[];
  readonly prerequisites: readonly string[];
}

/** The words of a list, without empty ones. */
const wordsOf = (list: string): string[] => list.split(BLANKS_RE).filter((word) => word !== "");

/** Whether a line may start or end a rule: no recipe line, blank line or comment line. */
const isRuleLine = (line: string): boolean =>
  !line.startsWith(RECIPE_PREFIX) &&
  line.trim() !== "" &&
  !line.trimStart().startsWith(COMMENT_MARK);

/** Each line that starts or ends a rule, in order: a rule header, or another line (no rule). */
function ruleLines(text: string): RuleNames[] {
  const found: RuleNames[] = [];
  let start = 0;
  for (const line of text.split(NEWLINE)) {
    if (isRuleLine(line)) {
      const header = RULE_HEADER_RE.exec(line);
      const targets = header === null ? [] : wordsOf(header[1] ?? "");
      found.push({ start, targets, prerequisites: wordsOf(header?.[2] ?? "") });
    }
    start += line.length + NEWLINE.length;
  }
  return found;
}

/** The stem a pattern target matches in a name, or undefined. */
function stemOf(pattern: string, name: string): string | undefined {
  const at = pattern.indexOf(PATTERN);
  const prefix = pattern.slice(0, at);
  const suffix = pattern.slice(at + PATTERN.length);
  const isMatch =
    name.length > prefix.length + suffix.length && name.startsWith(prefix) && name.endsWith(suffix);
  return isMatch ? name.slice(prefix.length, name.length - suffix.length) : undefined;
}

/** The value of each automatic variable of a rule, where one holds the old name. */
function ruleValues(rule: RuleNames, names: readonly string[]): ReadonlyMap<string, string> {
  const pickOld = (values: readonly string[]) => values.find((value) => OLD_NAME_RE.test(value));
  const patterns = rule.targets.filter((target) => target.includes(PATTERN));
  const stems = patterns.flatMap((pattern) => names.flatMap((name) => stemOf(pattern, name) ?? []));
  const all = rule.prerequisites.join(BLANK);
  const values: [string, string | undefined][] = [
    ["@", pickOld(rule.targets)],
    ["<", pickOld(rule.prerequisites.slice(0, 1))],
    ["^", OLD_NAME_RE.test(all) ? all : undefined],
    ["+", OLD_NAME_RE.test(all) ? all : undefined],
    ["*", pickOld(stems)],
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
 * Reads the automatic variables of the recipe lines of a Makefile (above): `at(offset)` gives
 * a recipe text at that offset with them read. The rules are read once; the recipes must be
 * asked in order of their offsets.
 */
export function automaticVariableReader(text: string): (offset: number, recipe: string) => string {
  const rules = ruleLines(text);
  // A stem that holds the old name comes from a name that holds it: only those are matched.
  const names = rules
    .flatMap((rule) => [...rule.targets, ...rule.prerequisites])
    .filter((name) => name.includes(GENERATOR_COMMAND));
  let next = 0;
  let values: ReadonlyMap<string, string> = new Map();
  return (offset, recipe) => {
    for (; next < rules.length && (rules[next]?.start ?? 0) < offset; next += 1) {
      values = ruleValues(rules[next] as RuleNames, names);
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
