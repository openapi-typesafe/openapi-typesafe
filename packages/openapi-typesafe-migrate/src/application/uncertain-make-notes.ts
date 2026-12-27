import type { UncertainCause } from "../domain/make-line-types.js";

/** Why make text was kept, by the cause the reader gives (make-line-types.ts `UncertainCause`). */
export const UNCERTAIN_MAKE_TEXT_NOTES: Readonly<Record<UncertainCause, string>> = {
  "rejected-line":
    'GNU make stops on this line ("missing separator"), so it runs nothing of this Makefile ' +
    "and the line was kept: fix the line (a recipe line starts with a tab), then rename",
  "computed-line":
    "this line is no rule as written: make expands it and may read the value as a rule with " +
    "a recipe, or stop on it, so it was kept: where it runs the generator, rename",
  "recipe-outside-rule":
    "this line starts with the recipe prefix outside a rule the tool reads: make runs it for " +
    "a rule head it computes, or stops on it, so it was kept: where it runs the generator, rename",
  "unknown-prefix":
    "the tool does not know the recipe prefix (.RECIPEPREFIX) of this rule, so this line may " +
    "be a recipe line or not and was kept: where it runs the generator, rename",
  "conditional-value":
    "make pastes a value here that differs by the branch of a conditional (ifdef, ifeq), or by " +
    "the target make builds this recipe for (a value set for a target, `gen: V = …`, also " +
    "holds in the recipes of the prerequisites make builds for it), and the values run " +
    "different programs, so the line was kept: where it runs the generator, rename",
  "shared-value":
    "make pastes this value into recipes that run different programs with it (a value set for " +
    "some targets differs between them), so the line was kept: rename only where the value " +
    "runs the generator, for example by giving those recipes a value of their own",
  "deep-paste":
    "make pastes a value here that nests deeper than the tool reads, pastes itself, or makes " +
    "the line longer than the tool reads, so the line was kept: where it runs the generator, " +
    "rename",
  "deep-eval":
    "this is eval text nested deeper than the tool reads, so it was kept: where it runs the " +
    "generator, rename",
};
