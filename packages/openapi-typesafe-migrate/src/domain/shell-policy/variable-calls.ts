import { commandRoles } from "../command-roles.js";
import { appendAll } from "../list-append.js";
import { shellAssignments } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellWord } from "../shell-word-parts.js";
import { setsFieldSeparator } from "./open-names.js";
import { variableAttributes } from "./variable-attributes.js";

/**
 * The names a command runs when its program word is a variable (ADR-048, eighteenth and
 * nineteenth reviews): `c=f; $c -it` calls the function `f`, since the shell looks a function up
 * by the expanded name, and `n=f; c=n; ${!c} -it` calls it through the variable `c` names. Where
 * every assignment of the variables in the script is a literal word, the call runs one of those
 * names; else (an assignment from an expansion, none the script shows, or a program word with
 * any other expansion) it may run any function, and its words are not known to reach one alone.
 */

/** A program word that is one variable: `$c`, `${c}`, `"$c"`. */
const VARIABLE_PROGRAM_RE = /^\$\{?([A-Za-z_]\w*)\}?$/;
/** A program word that names a variable by another one's value: `${!c}`. */
const INDIRECT_PROGRAM_RE = /^\$\{!([A-Za-z_]\w*)\}$/;
/** Text that an assignment value expands. */
const EXPANSION_RE = /[$`]/;
/**
 * A program word that is one other expansion as a whole (`${c:-f}`, `$(pick)`): it may expand to
 * any name. A word with text around an expansion (`$HOME/bin/x`) is a path, no function's name.
 */
const WHOLE_EXPANSION_RE = /^(?:\$\{[^}]*\}|\$\([^)]*\)|`[^`]*`)$/;

/** The names a variable's assignments give it, or undefined where one of them is not literal. */
export type VariableNames = ReadonlyMap<string, ReadonlySet<string> | undefined>;

/**
 * The literal values each variable of a script is assigned, read once per script. Each
 * variable keeps one set that grows in place, so a script that assigns a variable N times does
 * N steps of work, not N copies of a growing list.
 */
export function variableNames(invocations: readonly Invocation[]): VariableNames {
  const names = new Map<string, Set<string> | undefined>();
  // A set of IFS or a name reference leaves the names a variable runs unknown (open-names.ts).
  const isSplitOpen = setsFieldSeparator(invocations);
  // A name with an attribute (a reference, a case, an integer) runs no value as written.
  const attributes = variableAttributes(invocations);
  for (const { words } of invocations) {
    for (const { name, value, word, isAppend } of shellAssignments(words)) {
      const raw = word.raw.slice(word.raw.indexOf("=") + 1);
      const known = names.has(name) ? names.get(name) : new Set<string>();
      const of = attributes.of(name);
      const isReference = of?.isReference === true;
      const isLiteral =
        !isAppend &&
        !isSplitOpen &&
        of === undefined &&
        !EXPANSION_RE.test(raw) &&
        known !== undefined;
      names.set(name, isLiteral ? known.add(value) : undefined);
      if (isReference) {
        names.set(value, undefined);
      }
    }
  }
  for (const name of attributes.names()) {
    names.set(name, undefined);
  }
  return names;
}

/** The names that the variables named by the values of `variable` hold, or undefined. */
function indirectNames(variable: string, names: VariableNames): string[] | undefined {
  const named = names.get(variable);
  if (named === undefined) {
    return undefined;
  }
  const found: string[] = [];
  for (const one of named) {
    const values = names.get(one);
    if (values === undefined) {
      return undefined;
    }
    appendAll(found, values);
  }
  return found;
}

/**
 * What a program word calls: its own name; the names of the variable it expands, also through
 * `${!c}`; or undefined where that variable may hold any name, or the word expands otherwise.
 */
export function calledNames(
  program: ShellWord,
  names: VariableNames,
): readonly string[] | undefined {
  const { value } = program;
  const variable = VARIABLE_PROGRAM_RE.exec(value)?.[1];
  if (variable !== undefined) {
    const held = names.get(variable);
    return held === undefined ? undefined : [...held];
  }
  const indirect = INDIRECT_PROGRAM_RE.exec(value)?.[1];
  if (indirect !== undefined) {
    return indirectNames(indirect, names);
  }
  return WHOLE_EXPANSION_RE.test(value) ? undefined : [value];
}

/**
 * The word values of a command, with a program that is a variable read as the one name the text
 * gives it (`PM=pnpm; $PM gen`); a variable that may hold another stays as it is written.
 */
export function programValues({ words }: Invocation, names: VariableNames): string[] {
  const values = words.map(({ value }) => value);
  const at = commandRoles(words).program;
  const variable = VARIABLE_PROGRAM_RE.exec(values[at ?? -1] ?? "")?.[1];
  const [name, ...others] = (variable === undefined ? undefined : names.get(variable)) ?? [];
  return at === undefined || name === undefined || others.length > 0
    ? values
    : values.with(at, name);
}
