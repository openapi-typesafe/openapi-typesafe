import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * Where the report places what make builds from a value and a recipe line (review round 2 of
 * ADR-048 step 5, L1 to L3): one outcome per word, each piece of a word named where it is
 * written, and a rename named on the line it edits.
 */

const OLD_RUN = "RUN npx [openapi-typescript] [a.yaml] [-it]";
const NEW_RUN = "RUN npx [openapi-typesafe] [a.yaml] [--immutable]";
const APPEND_CHAIN =
  "GEN = cd . ;\nGEN += npx\nGEN += openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n";
const ESCAPE_FROM_VALUE =
  "E :=\nGEN = cd . ; npx openapi-typescript a.yaml \\$(E)\ngen:\n\t$(GEN)-it\n";

describe("migrateProject and the places of pasted values", () => {
  it("migrateProject renames a word an appended value writes, with no step on it", async () => {
    const migrated = await migratedMakefile({ Makefile: APPEND_CHAIN }, {});

    expect(migrated.text).toContain("GEN += openapi-typesafe\n");
    expect(migrated.text).toContain("\t$(GEN) a.yaml --immutable\n");
    expect(migrated.steps).toEqual([]);
  });

  it("migrateProject names each piece of a word a value and a recipe write together", async () => {
    const text = "GEN = npx 'openapi-\ngen:\n\t$(GEN)typescript' a.yaml -it\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(migrated.steps).toEqual([
      expect.objectContaining({
        kind: "old-name-in-command",
        location: "Makefile:1",
        pieces: [
          { text: "'openapi-", location: "Makefile:1" },
          { text: "typescript'", location: "Makefile:3" },
        ],
      }),
    ]);
  });

  it("manualStepMessage names each piece of a flag a value and a recipe write together", async () => {
    const text = "F = cd . ; npx openapi-typescript a.yaml -\ngen:\n\t$(F)it\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(migrated.text).toContain("\t$(F)it\n");
    expect(migrated.steps.map(manualStepMessage)).toEqual([
      'Makefile:1: -it is an old flag of the generator, built of "-" (Makefile:1) and "it" ' +
        "(Makefile:3), which make joins from text written in different places, so it was kept: " +
        "rename -it to --immutable",
    ]);
  });

  it("migrateProject reports a flag renamed after a value's escape on the recipe line", async () => {
    const { changes } = await migratedMakefile({ Makefile: ESCAPE_FROM_VALUE }, {});

    expect(changes).toContainEqual(expect.objectContaining({ location: "Makefile:4" }));
    expect(changes).not.toContainEqual(
      expect.objectContaining({ kind: "flag-renamed", location: "Makefile:2" }),
    );
  });

  it.skipIf(MAKE === undefined).each([
    ["an appended value", APPEND_CHAIN],
    ["an escape a value ends with", ESCAPE_FROM_VALUE],
  ])("migrateProject renames %s as make runs it", async (_, text) => {
    const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});
    const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

    expect(before.stdout).toContain(OLD_RUN);
    expect(after.stdout).toContain(NEW_RUN);
  });
});
