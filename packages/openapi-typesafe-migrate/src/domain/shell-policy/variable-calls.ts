import { shellAssignments } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellWord } from "../shell-word-parts.js";

/**
 * The names a command runs when its program word is a variable (ADR-048, eighteenth review):
 * `c=f; $c -it` calls the function `f`, since the shell looks a function up by the expanded name.
 * Where every assignment of the variable in the script is a literal word, the call runs one of
 * those names; else (an assignment from an expansion, or none the script shows) it may run any
 * function, and its words are not known to reach one alone.
 */

/** A program word that is one variable: `$c`, `${c}`, `"$c"`. */
const VARIABLE_PROGRAM_RE = /^\$\{?([A-Za-z_]\w*)\}?$/;
/** Text that an assignment value expands: a parameter or a command substitution. */
const EXPANSION_RE = /[$`]/;

/** The names a variable's assignments give it, or undefined where one of them is not literal. */
export type VariableNames = ReadonlyMap<string, readonly string[] | undefined>;

/** The literal values each variable of a script is assigned, read once per script. */
export function variableNames(invocations: readonly Invocation[]): VariableNames {
  const names = new Map<string, string[] | undefined>();
  for (const { words } of invocations) {
    for (const { name, value, word, isAppend } of shellAssignments(words)) {
      const raw = word.raw.slice(word.raw.indexOf("=") + 1);
      const known = names.has(name) ? names.get(name) : [];
      const isLiteral = !isAppend && !EXPANSION_RE.test(raw) && known !== undefined;
      names.set(name, isLiteral ? [...known, value] : undefined);
    }
  }
  return names;
}

/**
 * What a program word calls: its own name; the names of the variable it expands; or undefined
 * where that variable may hold any name (above).
 */
export function calledNames(
  program: ShellWord,
  names: VariableNames,
): readonly string[] | undefined {
  const variable = VARIABLE_PROGRAM_RE.exec(program.value)?.[1];
  if (variable === undefined) {
    return [program.value];
  }
  return names.get(variable);
}
