import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * A recipe that writes a file the Makefile includes: make remakes the file and reads it as
 * Makefile lines (it runs the recipes that remake makefiles even with `-n`), so the text the
 * recipe writes runs later, where the tool does not read it. ADR-048 item 6 gives its old names
 * steps. An earlier version renamed the written command line, with no step.
 */

const WRITTEN = "echo 'gen: ; npx openapi-typescript a.yaml -it'";

describe.skipIf(MAKE === undefined)("migrateProject and a recipe that writes an include", () => {
  it.each(["$@", "gen.mk"])(
    "migrateProject gives a step for a generator written to the include as %s",
    async (name) => {
      const text = `include gen.mk\ngen.mk:\n\t${WRITTEN} > ${name}\n`;

      const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(run.stdout).toContain("npx openapi-typescript a.yaml -it");
      expect(migrated.text).toBe(text);
      expect(migrated.steps).toEqual([
        expect.objectContaining({ kind: "old-name-in-command", word: "openapi-typescript" }),
      ]);
    },
  );
});
