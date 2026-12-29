import type { JustValue } from "./just-concatenations.js";
import { assignedValues, expressionValue, type JustText } from "./just-expression-values.js";
import { joinedTexts, type NamedText } from "./just-joined-values.js";
import type { RecipeHeader } from "./just-recipe-parameters.js";

/**
 * The values of a justfile's variables as just evaluates them (round 23): each assignment, and
 * each recipe parameter's default, which reads the file's variables and the recipe's earlier
 * parameters (`gen a="-it" flags=a:`, `flags=(f + "t")`).
 */

/** An assignment of a justfile: its name and its value's expression. */
export interface NamedExpression extends JustValue {
  readonly name: string;
}

/** The values of a justfile's variables: assigned, per recipe, and joined over the file. */
export interface JustVariableValues {
  /** The value the file assigns each name. */
  readonly assigned: ReadonlyMap<string, JustText>;
  /** The default of each parameter of a recipe, in order. */
  readonly ownValues: (header: RecipeHeader) => readonly NamedText[];
  /** Each name's assigned and default values joined, for text outside a recipe's lines. */
  readonly fileValues: ReadonlyMap<string, JustText>;
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** The defaults of a recipe's parameters, each reading the earlier ones before the file's. */
function recipeDefaults(
  text: string,
  header: RecipeHeader,
  assigned: (name: string) => JustText,
): NamedText[] {
  const own = new Map<string, JustText>();
  for (const found of header.defaults) {
    const lookup = (name: string) => (own.has(name) ? own.get(name) : assigned(name));
    own.set(found.name, expressionValue(text, found, lookup));
  }
  return [...own].map(([name, value]) => ({ name, value }));
}

/**
 * The values of a justfile's variables (above). A name of `unknown` has several, by the root that
 * runs the module (just-source.ts), so no one of them is known.
 */
export function justVariableValues(
  text: string,
  assignments: readonly NamedExpression[],
  headers: readonly RecipeHeader[],
  unknown: ReadonlySet<string> = NO_NAMES,
): JustVariableValues {
  const sure = assignments.filter(({ name }) => !unknown.has(name));
  const lookup = assignedValues(text, new Map(sure.map((found) => [found.name, found])));
  const assigned = new Map(assignments.map(({ name }) => [name, lookup(name)] as const));
  const defaults = new Map(headers.map((header) => [header, recipeDefaults(text, header, lookup)]));
  const ownValues = (header: RecipeHeader) => defaults.get(header) ?? [];
  const fileValues = joinedTexts([
    ...[...assigned].map(([name, value]) => ({ name, value })),
    ...[...defaults.values()].flat(),
  ]);
  return { assigned, ownValues, fileValues };
}
