import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * A variable whose value holds several commands (`GEN = cd api && npx openapi-typescript`). Make
 * pastes the value into the line before the shell reads it, so the words after `$(GEN)` are the
 * arguments of the value's last command. An earlier version read only the first command of the
 * value: `foo` ran no generator, so it renamed the value and kept `-it` after `$(GEN)` with no
 * word to the user, while make ran the generator with it.
 */

const RENAMED_FLAGS = "$(GEN) a.yaml --immutable";

const RECIPES: readonly (readonly [string, string])[] = [
  ["a ;", "GEN = cd . ; npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["a &&", "GEN = cd . && npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["a pipe", "GEN = true | npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["a line break", "define GEN\ncd .\nnpx openapi-typescript\nendef\ngen:\n\t$(GEN) a.yaml -it\n"],
  [
    "eval text",
    "GEN = cd . ; npx openapi-typescript\ndefine T\ngen:\n\t$$(GEN) a.yaml -it\nendef\n$(eval $(T))\n",
  ],
];

describe.skipIf(MAKE === undefined)("migrateProject and a value of several commands", () => {
  it.each(RECIPES)(
    "migrateProject renames the flags after a value with %s, as make runs them",
    async (_, text) => {
      const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(run.stdout).toContain("npx openapi-typescript a.yaml -it");
      expect(migrated.text).toContain(RENAMED_FLAGS);
      expect(migrated.steps).toEqual([]);
    },
  );

  it("migrateProject renames the flags after such a value in a $(shell) call", async () => {
    const text = "GEN = cd . ; npx openapi-typescript\nX := $(shell $(GEN) a.yaml -it)\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(migrated.text).toContain(`$(shell ${RENAMED_FLAGS})`);
    expect(migrated.steps).toEqual([]);
  });

  // The value's first command runs the generator with its own words; the words after `$(GEN)`
  // go to `echo`, so they stay.
  it("migrateProject keeps the words after a value whose last command is another", async () => {
    const text = "GEN = npx openapi-typescript a.yaml -it ; echo\ngen:\n\t$(GEN) b.yaml -it\n";

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain("; echo b.yaml -it");
    expect(migrated.text).toBe(
      "GEN = npx openapi-typesafe a.yaml --immutable ; echo\ngen:\n\t$(GEN) b.yaml -it\n",
    );
  });
});
