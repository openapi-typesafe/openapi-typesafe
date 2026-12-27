import { describe, expect, it } from "vitest";
import { recordedProjects } from "../support/decision-changes.js";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";
import { makeCrashes } from "../support/make-generator-oracle.js";

/**
 * Include cycles that make follows (ADR-048 item 6). Make reads such a cycle until it crashes or
 * runs out of files, in an order the tool cannot prove, so a variable that a file of the cycle
 * assigns is uncertain from the include on, and its use is a step, never a rename. An earlier
 * version passed over the include that closes the cycle and read on: in fixture 404 it renamed
 * the flag after `$(GEN)`, while make crashes there, and read once each the files set GEN by
 * `override` to text that is no generator.
 */

const RECIPE = "gen:\n\t$(GEN) a.yaml -it\n";
const FIXTURE_404 = 404;
/**
 * A stop for a hung run only: make follows the cycle until it crashes, which takes about 1 s on
 * an idle machine and over 5 s, vitest's default, at a load of 300 on ten cores (2026-12-05).
 */
const CYCLE_TIMEOUT_MS = 60_000;

/** Two files that include each other, the second of which sets the generator. */
const TWO_FILE_CYCLE = {
  Makefile: `-include a.mk\n${RECIPE}`,
  "a.mk": "-include b.mk\n",
  "b.mk": "-include a.mk\nGEN := npx openapi-typescript\n",
};

describe.skipIf(MAKE === undefined)("migrateProject and include cycles", () => {
  it("migrateProject gives a step for a variable that a two-file include cycle sets", {
    timeout: CYCLE_TIMEOUT_MS,
  }, async () => {
    const run = makeDryRun(MAKE ?? "", { files: TWO_FILE_CYCLE, goal: "gen" });
    const migrated = await migratedMakefile(TWO_FILE_CYCLE, {});

    const crashes = makeCrashes({
      make: MAKE ?? "",
      project: { files: TWO_FILE_CYCLE, unlisted: {} },
      path: "Makefile",
    });
    expect(crashes || run.status !== 0 || run.stdout.includes("openapi-typescript")).toBe(true);
    expect(migrated.text).toBe(TWO_FILE_CYCLE.Makefile);
    expect(migrated.steps.map(({ kind }) => kind)).toEqual(["variable-not-only-generator"]);
  });

  it("migrateProject gives a step, not a rename, for fixture 404's include cycle", async () => {
    const project = recordedProjects()[FIXTURE_404];
    if (project === undefined) {
      throw new Error(`fixture ${FIXTURE_404} is not recorded`);
    }

    const migrated = await migratedMakefile(project.files, project.unlisted);

    expect(migrated.text).toBe(project.files.Makefile);
    expect(migrated.steps.length).toBeGreaterThan(0);
  });
});
