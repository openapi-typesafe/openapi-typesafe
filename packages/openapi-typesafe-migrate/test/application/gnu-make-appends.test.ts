import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * Appends to one variable (`+=`), as GNU make joins them. The tool reads a value that a later
 * `+=` replaces in the longer value only, so its work grows linearly with the appends; each
 * text must still be renamed where make runs the generator with it.
 */

const APPENDS = 50;
const RECIPE = "gen:\n\t$(G) a.yaml\n";

describe.skipIf(MAKE === undefined)("migrateProject and many appends to one variable", () => {
  it.each([
    ["one value", ""],
    ["a value a conditional extends", "ifdef CI\nG += -it\nendif\n"],
  ])("migrateProject renames the flag of each append to %s", async (_, tail) => {
    const text = `G = npx openapi-typescript\n${"G += -it\n".repeat(APPENDS)}${tail}${RECIPE}`;

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain(`npx openapi-typescript${" -it".repeat(APPENDS)} a.yaml`);
    expect(migrated.text.split("--immutable").length - 1).toBe(text.split("-it").length - 1);
    expect(migrated.steps).toEqual([]);
  });
});
