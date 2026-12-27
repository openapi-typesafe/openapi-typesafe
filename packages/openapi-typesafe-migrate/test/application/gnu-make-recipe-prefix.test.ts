import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * `.RECIPEPREFIX` as GNU make reads it: an earlier version took each recipe line to start with
 * a tab, so a Makefile that sets another prefix was read as rules without recipes, and the
 * generator it runs was passed over in silence. Here make itself (`make -n`) says whether it
 * runs the generator; the tool must rename it where make runs it for certain, give a manual
 * step where the prefix depends on what the tool does not know, and never rename where make
 * does not run it.
 */

const GENERATOR = "npx openapi-typescript a.yaml -o b.ts";
const RENAMED = "openapi-typesafe a.yaml";
const T = "\t";

type Outcome = "renamed" | "step" | "kept";

/** Each case: its name, the Makefile, the files beside it, and what the tool must do. */
const CASES: readonly (readonly [string, string, Record<string, string>, Outcome])[] = [
  ["`=`", `.RECIPEPREFIX = >\ngen:\n> ${GENERATOR}\n`, {}, "renamed"],
  ["`:=` with no blank", `.RECIPEPREFIX := @\ngen:\n@${GENERATOR}\n`, {}, "renamed"],
  ["an empty value", `.RECIPEPREFIX = >\n.RECIPEPREFIX =\ngen:\n${T}${GENERATOR}\n`, {}, "renamed"],
  ["`+=` to the empty value", `.RECIPEPREFIX += >\ngen:\n> ${GENERATOR}\n`, {}, "renamed"],
  [
    "`+=` after a value",
    `.RECIPEPREFIX = >\n.RECIPEPREFIX += @\ngen:\n> ${GENERATOR}\n`,
    {},
    "renamed",
  ],
  ["`define`", `define .RECIPEPREFIX\n>\nendef\ngen:\n> ${GENERATOR}\n`, {}, "renamed"],
  [
    "an include",
    `include p.mk\ngen:\n> ${GENERATOR}\n`,
    { "p.mk": ".RECIPEPREFIX = >\n" },
    "renamed",
  ],
  [
    "a define body",
    `.RECIPEPREFIX = >\ndefine X\n>endef\nendef\ngen:\n> ${GENERATOR}\n`,
    {},
    "renamed",
  ],
  ["a conditional", `ifdef CI\n.RECIPEPREFIX = >\nendif\ngen:\n> ${GENERATOR}\n`, {}, "step"],
  ["a simple reference", `X = >\n.RECIPEPREFIX := $(X)\ngen:\n> ${GENERATOR}\n`, {}, "step"],
  ["a tab line after a set prefix", `.RECIPEPREFIX = >\ngen:\n${T}${GENERATOR}\n`, {}, "kept"],
  ["`?=`", `.RECIPEPREFIX ?= >\ngen:\n> ${GENERATOR}\n`, {}, "kept"],
  ["a recursive reference", `X = >\n.RECIPEPREFIX = $(X)\ngen:\n> ${GENERATOR}\n`, {}, "kept"],
  ["`undefine`", `.RECIPEPREFIX = >\nundefine .RECIPEPREFIX\ngen:\n${T}${GENERATOR}\n`, {}, "kept"],
];

describe.skipIf(MAKE === undefined)("migrateProject and .RECIPEPREFIX", () => {
  it.each(CASES)(
    "migrateProject reads a recipe prefix set by %s",
    async (_, text, files, outcome) => {
      const run = makeDryRun(MAKE ?? "", { files: { ...files, Makefile: text }, goal: "gen" });
      const migrated = await migratedMakefile({ ...files, Makefile: text }, {});

      const isRun = run.status === 0 && run.stdout.includes(GENERATOR);
      const isRenamed = migrated.text.includes(RENAMED);
      const hasStep = migrated.steps.some(({ kind }) => kind === "uncertain-make-text");
      expect({ isRun, isRenamed, hasStep }).toEqual({
        isRun: outcome === "renamed" || (outcome === "step" && isRun),
        isRenamed: outcome === "renamed",
        // Where make stops on a kept line, it is uncertain text: a step, never silent.
        hasStep: outcome === "step" || (outcome === "kept" && run.status !== 0),
      });
    },
  );
});
