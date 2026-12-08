import { describe, expect, it } from "vitest";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * A make value read in every reading that reaches its use (ADR-048, sixteenth review): make
 * expands a recursive value where it is used, so a value set for some targets (`a: P = …`, a
 * pattern `gen-%: P = …`) changes what another value pastes in their recipes only. A flag in
 * text that recipes read with different programs is one step, never handed to the other one.
 */

const GENERATOR = "cd . && npx openapi-typescript";
const SHARED_FLAG_CASES: readonly (readonly [string, string])[] = [
  [
    "a value for one target that runs the generator",
    `Q = $(P) a.yaml -it\nP = npx other\na: P = ${GENERATOR}\na:\n\t$(Q)\nb:\n\t$(Q)\n`,
  ],
  [
    "a value for one target that runs another program",
    `Q = $(P) a.yaml -it\nP = ${GENERATOR}\na: P = npx other\na:\n\t$(Q)\nb:\n\t$(Q)\n`,
  ],
  [
    "a pattern value that runs the generator",
    `Q = $(P) a.yaml -it\nP = npx other\ngen-%: P = ${GENERATOR}\ngen-x:\n\t$(Q)\nother:\n\t$(Q)\n`,
  ],
];

describe("migrateProject and the readings of a make value", () => {
  it.each(SHARED_FLAG_CASES)(
    "migrateProject keeps -it read with %s and another program, with a step",
    async (_, text) => {
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(migrated.text).toContain("Q = $(P) a.yaml -it\n");
      expect(migrated.steps).toEqual([
        expect.objectContaining({
          kind: "uncertain-make-text",
          cause: "shared-value",
          renames: [expect.objectContaining({ from: "-it", to: "--immutable" })],
        }),
      ]);
    },
  );

  it("migrateProject renames -it in the recipe whose target value runs the generator", async () => {
    const text =
      `V0 = npx other\nV1 = $(V0)\ngen: V0 = ${GENERATOR}\n` +
      "gen:\n\t$(V1) a.yaml -it\nother:\n\t$(V1) b.yaml -it\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(migrated.text).toContain("\t$(V1) a.yaml --immutable\n");
    expect(migrated.text).toContain("\t$(V1) b.yaml -it\n");
    expect(migrated.steps).toEqual([]);
  });

  it("migrateProject renames -it when the value every recipe reads runs the generator", async () => {
    const text = `Q = $(P) a.yaml -it\nP = npx other\na:\n\t$(Q)\nP = ${GENERATOR}\nb:\n\t$(Q)\n`;

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(migrated.text).toContain("Q = $(P) a.yaml --immutable\n");
    expect(migrated.steps).toEqual([]);
  });

  it("migrateProject gives a step where a nested value per branch writes shell syntax", async () => {
    const text =
      `ifdef X\nV0 = npx other\nelse\nV0 = ${GENERATOR}\nendif\nV1 = $(V0)\n` +
      "gen:\n\t$(V1) a.yaml -it\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(migrated.text).toContain("\t$(V1) a.yaml -it\n");
    expect(migrated.steps).toEqual([
      expect.objectContaining({
        kind: "uncertain-make-text",
        location: "Makefile:8",
        cause: "conditional-value",
      }),
    ]);
  });

  it.skipIf(MAKE === undefined)("migrateProject leaves the other target's program its flag", () => {
    const [, text] = SHARED_FLAG_CASES[1] as readonly [string, string];

    const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "a" });

    expect(before.stdout).toContain("RUN npx [other] [a.yaml] [-it]");
  });
});
