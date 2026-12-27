import { describe, expect, it } from "vitest";
import { makeArguments, makeFor, migratedMakefile } from "../support/gnu-make.js";
import { use } from "../support/makefile-projects.js";

/**
 * A Makefile value that a run may replace is open (file-variables.ts `isOpen`): `?=` keeps a
 * value from the environment, a test of `$(origin …)` sets one only when there is none, and a
 * caller's command line (`$(MAKE) gen FLAGS=-it`) replaces plain assignments. A whole reference
 * to such a value in the generator's argv blocks the rename, as an unknown variable does. GNU make
 * runs each project from its top Makefile, whose `export` gives the sub-make's environment.
 */

const FLAGS = use("FLAGS");
const GEN = `\tnpx openapi-typescript a.yaml ${FLAGS}\n`;
const PARENT = "export FLAGS = -it\nall:\n\t$(MAKE) -C sub gen\n";
const OLD_ARGUMENT = "[-it]";

/** Projects where make gives the generator `-it` that the file of the use does not write. */
const OPEN: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ["?=", { Makefile: PARENT, "sub/Makefile": `FLAGS ?= --alphabetize\ngen:\n${GEN}` }],
  [
    "override ?=",
    { Makefile: PARENT, "sub/Makefile": `override FLAGS ?= --alphabetize\ngen:\n${GEN}` },
  ],
  [
    "?= and +=",
    { Makefile: PARENT, "sub/Makefile": `FLAGS ?= --alphabetize\nFLAGS += -x\ngen:\n${GEN}` },
  ],
  [
    "a test of $(origin)",
    {
      Makefile: PARENT,
      "sub/Makefile": `ifeq ($(origin FLAGS),undefined)\nFLAGS = --alphabetize\nendif\ngen:\n${GEN}`,
    },
  ],
  [
    "a caller's command line in the same file",
    { Makefile: `FLAGS = --alphabetize\nall:\n\t$(MAKE) gen FLAGS=-it\ngen:\n${GEN}` },
  ],
  [
    "a caller's command line in another file",
    {
      Makefile: "all:\n\t$(MAKE) -C sub gen FLAGS=-it\n",
      "sub/Makefile": `FLAGS = --alphabetize\ngen:\n${GEN}`,
    },
  ],
];

const generatorFile = (files: Readonly<Record<string, string>>): string =>
  "sub/Makefile" in files ? "sub/Makefile" : "Makefile";

describe("Makefile values that a run may replace, against GNU make", () => {
  it.for(OPEN)("%s gives the generator a flag the file does not write", ([, files], context) => {
    const run = makeArguments(makeFor(context), { files, goal: "all" });

    expect(run.stdout).toContain(OLD_ARGUMENT);
  });

  it.each(OPEN)("%s blocks the rename with a step on the reference", async (_, files) => {
    const migrated = await migratedMakefile(files, {});

    const file = generatorFile(files);
    expect(migrated.files[file]).toBe(files[file]);
    expect(migrated.allSteps).toContainEqual(
      expect.objectContaining({ kind: "old-name-in-command", blockedBy: FLAGS }),
    );
  });

  it("a plain assignment that the environment does not replace renames", async (context) => {
    const files = {
      Makefile: PARENT,
      "sub/Makefile": `FLAGS = --alphabetize\ngen:\n\tnpx openapi-typescript a.yaml ${FLAGS} -it\n`,
    };
    const binary = makeFor(context);

    const migrated = await migratedMakefile(files, {});

    expect(migrated.allSteps).toEqual([]);
    expect(makeArguments(binary, { files: migrated.files, goal: "all" }).stdout).toContain(
      "RUN npx [openapi-typesafe] [a.yaml] [--alphabetize] [--immutable]",
    );
  });
});
