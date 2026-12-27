import type { OutsideMakeCall } from "./make-command-line-overrides.js";
import type { MakeRule } from "./make-line-types.js";
import { readMakeLines } from "./make-lines.js";
import { referencedNames } from "./make-referenced-names.js";
import type { ManualStep } from "./migration-findings.js";
import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * The recipe lines that run a name a caller sets to the old generator on make's command line
 * (round 25): `make gen N=openapi-typescript` with `npx $(N) a.yaml -it`, or `gen: $(N)` with
 * `npx $< a.yaml -it`. The Makefile does not write the name, so no edit renames it there; the
 * line gets its own step, beside the one at the caller.
 */

/** make's automatic variables, which give a rule's own names to its recipe. */
const AUTOMATIC_NAMES: ReadonlySet<string> = new Set(["@", "<", "^", "+", "?", "|", "*"]);

/** Whether some word of a rule's header references one of `names`. */
function isHeaderNaming(rule: MakeRule, names: ReadonlySet<string>): boolean {
  return [...rule.targets, ...rule.prerequisites].some((word) =>
    [...referencedNames(word, true).names].some((name) => names.has(name)),
  );
}

/** Whether a recipe line runs one of `names`, itself or through the rule's automatic names. */
function isRunning(recipe: string, names: ReadonlySet<string>, isHeader: boolean): boolean {
  return [...referencedNames(recipe).names].some(
    (name) => names.has(name) || (isHeader && AUTOMATIC_NAMES.has(name[0] ?? "")),
  );
}

/** The steps of the recipe lines (above), each at its line. */
export function commandLineRecipeSteps(
  text: string,
  file: string,
  calls: readonly OutsideMakeCall[],
  lineOf: (offset: number) => number,
): ManualStep[] {
  const names = new Set(calls.flatMap(({ generatorNames }) => [...(generatorNames ?? [])]));
  if (names.size === 0) {
    return [];
  }
  return readMakeLines(text).rules.flatMap((rule) => {
    const isHeader = isHeaderNaming(rule, names);
    return rule.recipes
      .filter(({ start, end }) => isRunning(text.slice(start, end), names, isHeader))
      .map(({ start }) => ({
        kind: "old-name-in-command" as const,
        location: `${file}:${lineOf(start)}`,
        word: GENERATOR_COMMAND,
      }));
  });
}
