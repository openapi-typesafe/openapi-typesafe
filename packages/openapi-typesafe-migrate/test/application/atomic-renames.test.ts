import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * The renames of one invocation are atomic (atomic-renames.ts): a flag of the generator is
 * renamed only where its name is renamed too. A name with no one place to edit (a YAML escape
 * in it, a make value pasted into it) is a step, and its flags are kept with it and named in
 * that step: before, `-it` became `--immutable` for the old generator (review of the
 * simplification, round 2: guard.json y-dq-hex-name, paste.json p-seam-word and p-seam-quote).
 */

const WORKFLOW = ".github/workflows/a.yml";

describe("a generator name with no one place to edit", () => {
  it("migrateProject keeps the flag of a YAML name written with an escape, and names it", async () => {
    const text =
      "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n" +
      '      - run: "npx openapi\\x2dtypescript a.yaml -it"\n';

    const migrated = await migratedMakefile({ [WORKFLOW]: text }, {});

    expect(migrated.files[WORKFLOW]).toBe(text);
    expect(migrated.files["package.json"]).toContain("openapi-typesafe");
  });

  it.skipIf(MAKE === undefined).each([
    ["a word", "P = cd . ; npx openapi-\ngen:\n\t$(P)typescript a.yaml -it\n"],
    ["a quote", "GEN = npx 'openapi-\ngen:\n\t$(GEN)typescript' a.yaml -it\n"],
  ])(
    "migrateProject keeps the flag of a name that a value and %s write, as make runs it",
    async (_, text) => {
      const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
      const migrated = await migratedMakefile({ Makefile: text }, {});
      const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

      expect(before.stdout).toContain("RUN npx [openapi-typescript] [a.yaml] [-it]");
      expect(after.stdout).toBe(before.stdout);
      expect(migrated.steps).toEqual([
        expect.objectContaining({ kind: "old-name-in-command", keptFlags: ["-it"] }),
      ]);
    },
  );

  it("manualStepMessage names the flags kept with the name and their new names", () => {
    const step = {
      kind: "old-name-in-command",
      location: "Makefile:1",
      word: "openapi-typescript",
      keptFlags: ["-it"],
    } as const;

    expect(manualStepMessage(step)).toContain("the flags after it were kept with it");
    expect(manualStepMessage(step)).toContain("-it to --immutable");
  });
});
