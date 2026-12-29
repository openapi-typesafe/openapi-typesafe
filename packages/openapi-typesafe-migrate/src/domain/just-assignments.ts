import { concatenationOperands, type JustOperand } from "./just-concatenations.js";
import { expressionAt, type JustLiteral } from "./just-expressions.js";
import type { RecipeParameter } from "./just-recipe-parameters.js";

/**
 * The assignments of a justfile (`gen := "npx …"`, `export flags := "--enum"`) and the names it
 * exports to the shells of its recipes.
 */

/** An assignment at the start of a line: `gen := …`, also `export gen := …`. */
const ASSIGNMENT_RE = /^(export[ \t]+)?([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:=[ \t]*/gm;
/** `set export` (also `:= true`): every variable and parameter reaches the recipes' shell. */
const SET_EXPORT_RE = /^set[ \t]+export(?:[ \t]*:=[ \t]*true)?[ \t]*(?:#.*)?$/m;

/** An assignment of a justfile: the variable, its value as written, and their places. */
export interface JustAssignment {
  readonly name: string;
  readonly isExported: boolean;
  /** The value as written, without a comment after it. */
  readonly value: string;
  readonly start: number;
  readonly valueStart: number;
  readonly end: number;
  readonly literals: readonly JustLiteral[];
  /** The parts of a value that joins strings and names with `+`, else undefined. */
  readonly operands: readonly JustOperand[] | undefined;
}

/** The assignments of a justfile, in order. */
export function assignmentsOf(text: string): JustAssignment[] {
  return [...text.matchAll(ASSIGNMENT_RE)].map((match) => {
    const valueStart = match.index + match[0].length;
    const { literals, end } = expressionAt(text, valueStart);
    const value = text.slice(valueStart, end).trim();
    const name = match[2] as string;
    const operands = concatenationOperands(text, { start: valueStart, end, literals });
    const isExported = match[1] !== undefined;
    const start = match.index;
    return { name, isExported, value, start, valueStart, end, literals, operands };
  });
}

/** An assignment as the expression of its value. */
export const valueExpression = ({ name, valueStart, end, literals }: JustAssignment) => ({
  name,
  start: valueStart,
  end,
  literals,
});

/** Whether the file exports every variable and parameter. */
export const isAllExported = (text: string): boolean => SET_EXPORT_RE.test(text);

/** The names that reach the shell of a recipe: all with `set export`, else the exported ones. */
export function exportedNames(
  text: string,
  assignments: readonly JustAssignment[],
  parameters: readonly RecipeParameter[],
): ReadonlySet<string> {
  const isAll = isAllExported(text);
  const names = [...assignments, ...parameters].filter((found) => isAll || found.isExported);
  return new Set(names.map((found) => found.name));
}
