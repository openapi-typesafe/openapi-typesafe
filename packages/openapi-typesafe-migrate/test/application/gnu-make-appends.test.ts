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
    ["a value a conditional extends", "ifdef WITH_TERMINAL\nG += -it\nendif\n"],
  ])("migrateProject renames the flag of each append to %s", async (_, tail) => {
    const text = `G = npx openapi-typescript\n${"G += -it\n".repeat(APPENDS)}${tail}${RECIPE}`;

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain(`npx openapi-typescript${" -it".repeat(APPENDS)} a.yaml`);
    expect(migrated.text.split("--immutable").length - 1).toBe(text.split("-it").length - 1);
    expect(migrated.steps).toEqual([]);
  });
});

/**
 * An own-line eval call that sets the variable before a `+=`: make runs another program with
 * the appended text (`docker run -it`). An earlier version read the `+=` as appended to the
 * generator only and renamed the flag. The tool reads the eval as the assignment it is, so the
 * generator never runs with the flag and the line stays as written.
 */
describe.skipIf(MAKE === undefined)("migrateProject and an eval that sets the variable", () => {
  it("migrateProject keeps a flag appended after an eval sets the variable", async () => {
    const text = `G = npx openapi-typescript\n$(eval G = docker run)\nG += -it\n${RECIPE}`;

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain("docker run -it a.yaml");
    expect(migrated.text).toContain("G += -it");
    expect(migrated.steps).toEqual([]);
  });
});

/**
 * A sub-make gets a generator command line and a flag in two command-line variables: it reads
 * both as values, and runs the flag after the generator. An earlier version renamed the generator
 * and read the flag's variable as nothing: `-it` stayed, silent. The tool does not follow where
 * the sub-make puts it, so it is a step.
 */
describe.skipIf(MAKE === undefined)("migrateProject and sub-make command-line values", () => {
  it("migrateProject gives a step for a flag a sub-make gets beside the generator", async () => {
    const text =
      "gen:\n\t$(MAKE) run GEN='npx openapi-typescript' FLAGS=-it\nrun:\n\t$(GEN) a.yaml $(FLAGS)\n";

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain("npx openapi-typescript a.yaml -it");
    expect(migrated.text).toContain("FLAGS=-it");
    expect(migrated.steps).toEqual([
      expect.objectContaining({ kind: "variable-not-only-generator", flags: ["-it"] }),
    ]);
  });
});
