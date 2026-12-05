import { spawnSync } from "node:child_process";
import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { makeText } from "../../src/domain/make-scripts/make-text.js";
import { recipeScript } from "../../src/domain/make-scripts/recipe-scripts.js";
import { sourceRange } from "../../src/domain/source/source-map.js";
import { folderWith, makeFor } from "../support/gnu-make.js";

/** The script of the first rule's recipe of a Makefile, with its holes as Source text. */
function firstRecipe(text: string) {
  const rule = readMakeLines(text).rules.find(({ recipes }) => recipes.length > 0);
  const isOneShell = readMakeLines(text).rules.some(({ targets }) => targets.includes(".ONESHELL"));
  const recipes = rule ?? { recipes: [], recipePrefix: "\t" };
  return recipeScript(makeText(text), recipes, { isOneShell });
}

/** The logical lines of a line-mode script that run a shell: not empty. */
const shellLines = (text: string): string[] =>
  text.split(/(?<!\\)\n/).filter((line) => line !== "");

const SHOW_ARGUMENTS = '#!/bin/sh\nshift\nprintf "%s\\001" "$1"\n';
const SEPARATOR = "\u0001";

/** What GNU make gives its shell for each run of the recipe of `gen`, with a POSIX shell. */
function makeShellTexts(make: string, makefile: string): string[] {
  const folder = folderWith({ Makefile: makefile, "bin/sh": SHOW_ARGUMENTS });
  try {
    chmodSync(join(folder, "bin/sh"), 0o755);
    const run = spawnSync(make, ["-s", "SHELL=./bin/sh", "gen"], {
      cwd: folder,
      encoding: "utf8",
    });
    return run.stdout.split(SEPARATOR).filter((text) => text !== "");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const RECIPES: readonly string[] = [
  "gen:\n\t@npx openapi-typescript a.yaml\n",
  "gen:\n\t@ -+ echo a \\\n\t  b $$x \\\n  c\n\t + @echo d\n",
  "gen: ; @echo a $$b \\\n\tc\n\techo d\n",
  "gen:\n\t@echo a\n\n\techo e\n# c\n\techo f\n\t# shell comment\n\t\n\t@\n\techo g\n",
  ".ONESHELL:\ngen:\n\t@echo a\n\t-@ echo b \\\n\tc\n\t  +echo d\n",
  ".ONESHELL:\ngen:\n\techo a\n\n\techo e\n# c\n\techo f\n\t\n\techo $$$$ g\n",
];

/** A braced make reference, written so that no template reads it. */
const BRACED_X = ["$", "{X}"].join("");

describe("recipeScript", () => {
  it.for(RECIPES)(
    "recipeScript gives the shell what GNU make gives it: %j",
    (makefile, context) => {
      const make = makeFor(context);
      const script = firstRecipe(makefile);
      const ours = script.mode === "whole" ? [script.text] : shellLines(script.text);

      expect(ours).toEqual(makeShellTexts(make, makefile));
    },
  );

  it("recipeScript keeps a make reference as a hole in its place", () => {
    const text = `gen:\n\t$(GEN) a.yaml ${BRACED_X}$Y $$Z\n`;

    const script = firstRecipe(text);

    expect(script.text).toBe(`$(GEN) a.yaml ${BRACED_X}$Y $Z`);
    expect(script.holes.map(({ span }) => script.text.slice(span.start, span.end))).toEqual([
      "$(GEN)",
      BRACED_X,
      "$Y",
    ]);
  });

  it("recipeScript maps a decoded $ to both signs of its $$", () => {
    const text = "gen:\n\techo $$HOME\n";

    const script = firstRecipe(text);
    const at = script.text.indexOf("$");

    expect(sourceRange(script.map, { start: at, end: at + 1 })).toEqual({
      start: text.indexOf("$$"),
      end: text.indexOf("$$") + 2,
    });
  });

  it("recipeScript reads an opener that nothing closes on its line as text", () => {
    const script = firstRecipe("gen:\n\techo $(X\n\techo ok\n");

    expect(script.holes).toEqual([]);
    expect(script.text).toBe("echo $(X\necho ok");
  });

  it("recipeScript reads a whole recipe under .ONESHELL", () => {
    expect(firstRecipe(".ONESHELL:\ngen:\n\ta\n\tb\n").mode).toBe("whole");
    expect(firstRecipe("gen:\n\ta\n\tb\n").mode).toBe("line");
  });
});
