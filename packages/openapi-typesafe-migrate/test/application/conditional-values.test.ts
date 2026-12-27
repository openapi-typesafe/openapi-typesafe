import { describe, expect, it } from "vitest";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * A value of shell syntax set in the branches of a conditional (review round 2 of step 5, M2):
 * make runs one branch, so the tool reads each. Where they agree the flag is renamed; where they
 * differ it is one step that names the flag, never silence.
 */

const BOTH_GENERATE =
  "ifdef OPENAPI_GEN_BRANCH\nGEN = cd . ; npx openapi-typescript\nelse\n" +
  "GEN = cd .. ; npx openapi-typescript\nendif\ngen:\n\t$(GEN) a.yaml -it\n";

const DIFFERING: readonly (readonly [string, string])[] = [
  [
    "an else branch with another program",
    "ifdef CI\nGEN = cd . ; npx openapi-typescript\nelse\nGEN = echo ;\nendif\ngen:\n\t$(GEN) a.yaml -it\n",
  ],
  [
    "one branch over a plain value",
    "GEN = echo\nifdef CI\nGEN = cd . ; npx openapi-typescript\nendif\ngen:\n\t$(GEN) a.yaml -it\n",
  ],
];

describe("migrateProject and a conditional value of shell syntax", () => {
  it.each(DIFFERING)(
    "migrateProject keeps -it after %s, with a step naming it",
    async (_, text) => {
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(migrated.text).toContain("\t$(GEN) a.yaml -it\n");
      expect(migrated.text).not.toContain("openapi-typescript");
      expect(migrated.steps).toEqual([
        expect.objectContaining({
          kind: "uncertain-make-text",
          cause: "conditional-value",
          renames: [expect.objectContaining({ from: "-it", to: "--immutable" })],
        }),
      ]);
    },
  );

  it("migrateProject renames -it when both branches run the generator", async () => {
    const migrated = await migratedMakefile({ Makefile: BOTH_GENERATE }, {});

    expect(migrated.text).toContain("\t$(GEN) a.yaml --immutable\n");
    expect(migrated.text).not.toContain("openapi-typescript");
    expect(migrated.steps).toEqual([]);
  });

  it.skipIf(MAKE === undefined)(
    "migrateProject renames -it as make runs it in the branch it takes",
    async () => {
      const migrated = await migratedMakefile({ Makefile: BOTH_GENERATE }, {});
      const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

      expect(after.stdout).toContain("RUN npx [openapi-typesafe] [a.yaml] [--immutable]");
      expect(after.stdout).not.toContain("openapi-typescript");
    },
  );
});
