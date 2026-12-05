import type { FileVariables } from "../file-variables.js";
import type { MakeLines, MakeRule } from "../make-lines.js";
import type { EmbeddedRead } from "../shell-policy/embedded-findings.js";
import type { ShellWord } from "../shell-word-parts.js";
import { type SourceMap, sourceSpan } from "../source/source-map.js";
import { makeText } from "./make-text.js";
import { type RecipeMode, recipeScript } from "./recipe-scripts.js";

/**
 * The make front-end of ADR-048: the shell texts of a Makefile, each an EmbeddedScript with its
 * map to the joined text and its make references as holes, which the same InvocationFinder,
 * policy and data-safety rule read as every other front-end's.
 */

/** The special target that makes one shell read each whole recipe. */
const ONE_SHELL_TARGET = ".ONESHELL";

/** A shell text of a Makefile, and where it starts in the joined text. */
export interface MakeScriptRead {
  readonly read: EmbeddedRead;
  readonly start: number;
}

/**
 * The variables of a Makefile, looked up where the Source writes a word: a make reference is
 * told from the shell's `$(…)` (written `$$(…)`) only there.
 */
export function placedVariables(variables: FileVariables, map: SourceMap): FileVariables {
  const placed = (word: ShellWord): ShellWord | undefined => {
    const span = sourceSpan(map, word);
    return span === undefined ? undefined : { ...word, start: span.start, end: span.end };
  };
  return {
    programAt: (word) => {
      const found = placed(word);
      return found === undefined ? undefined : variables.programAt(found);
    },
    referenceAt: (word) => {
      const found = placed(word);
      return found === undefined ? undefined : variables.referenceAt(found);
    },
  };
}

/** How make runs the recipes of the rules: `.ONESHELL` anywhere sets it for all. */
const recipeMode = (rules: readonly MakeRule[]): RecipeMode => ({
  isOneShell: rules.some(({ targets }) => targets.includes(ONE_SHELL_TARGET)),
});

/** The recipes of the rules of a Makefile's joined text, each one script. */
export function recipeReads(
  text: string,
  lines: Pick<MakeLines, "rules">,
  variables: FileVariables,
): MakeScriptRead[] {
  const make = makeText(text);
  const mode = recipeMode(lines.rules);
  const variablesIn = (map: SourceMap) => placedVariables(variables, map);
  return lines.rules
    .filter(({ recipes }) => recipes.length > 0)
    .map(({ recipes }) => ({
      read: { script: recipeScript(make, recipes, mode), variablesIn },
      start: (recipes[0] as { start: number }).start,
    }));
}
