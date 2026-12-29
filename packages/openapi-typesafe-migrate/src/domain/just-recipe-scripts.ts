import type { JustAssignment } from "./just-assignments.js";
import { interpolationsOf } from "./just-expressions.js";
import type { RecipeHeader } from "./just-recipe-parameters.js";
import { justScripts } from "./just-scripts.js";
import { otherProgramRecipes, shellScriptBodies } from "./just-shebang-recipes.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import type { Span } from "./source/span.js";

/**
 * The shell scripts of a justfile's recipes, for the policy (justfile-migration.ts) and the call
 * graph (just-calls.ts): both read the same texts at the same places.
 */

/** The hole of an interpolation, which just fills before the shell reads the line. */
const interpolationHole = (start: number, end: number) => ({
  kind: "just-interpolation" as const,
  span: { start, end },
});

/** The scripts of the recipes, and the spans that just or another program reads. */
export function recipeScripts(
  text: string,
  read: {
    readonly assignments: readonly JustAssignment[];
    readonly headers: readonly RecipeHeader[];
  },
): { readonly scripts: EmbeddedScript[]; readonly skipped: readonly Span[] } {
  const { assignments, headers } = read;
  const holes = interpolationsOf(text).map(({ start, end }) => interpolationHole(start, end));
  const skipped = [...assignments, ...headers, ...otherProgramRecipes(text, headers)];
  const shellBodies = shellScriptBodies(text, headers);
  return { scripts: justScripts(text, { skipped, shellBodies, holes }), skipped };
}
