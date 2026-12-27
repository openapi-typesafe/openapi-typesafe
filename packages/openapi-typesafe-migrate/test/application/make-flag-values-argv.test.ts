import { describe, expect, it } from "vitest";
import { makeArguments, makeFor, migratedMakefile } from "../support/gnu-make.js";
import { renamedArgument } from "../support/shell-argv.js";

/**
 * The flag values of Makefiles from review rounds 5 and 6 of the simplification, against GNU
 * make: a real run with stubs prints the argv the generator gets (`RUN npx [a.yaml] [-it]`).
 * Where the tool renames, make runs the renamed argv; where it blocks, the run gives the
 * generator an old flag, from the file's own text the tool cannot rename or from outside it. A
 * shell variable of a recipe (`$$FLAGS`) that the recipe does not set reads make's value as
 * `$(FLAGS)` does: make exports it, or a value the environment gave, with the file's value.
 */

const OLD_ARGUMENT = "[-it]";
const GEN = "\tnpx openapi-typescript a.yaml $(FLAGS)\n";
const SHELL_GEN = "\tnpx openapi-typescript a.yaml $$FLAGS -it\n";
const EXTRA = { EXTRA: "-it" };
const OUTSIDE = { FLAGS: "-it" };

interface MakeCase {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly goal?: string;
  readonly environment?: Readonly<Record<string, string>>;
  /** The word that blocks the rename, as written; `$(FLAGS)` when none is given. */
  readonly blocker?: string;
  /** The file that runs the generator; `Makefile` when none is given. */
  readonly file?: string;
}

const KNOWN: readonly MakeCase[] = [
  {
    name: "a set in the recipe line of the use",
    files: { Makefile: "gen:\n\tFLAGS=--alphabetize; npx openapi-typescript a.yaml $$FLAGS -it\n" },
    environment: OUTSIDE,
  },
  {
    name: "a define of a new flag",
    files: { Makefile: `define FLAGS\n--alphabetize\nendef\ngen:\n${GEN}` },
  },
  { name: "a plain set", files: { Makefile: `FLAGS = --alphabetize\ngen:\n${GEN}` } },
  {
    name: "a plain set that a parent's export does not replace",
    files: {
      Makefile: "export FLAGS = -it\nall:\n\t$(MAKE) -C api gen\n",
      "api/Makefile": `FLAGS = --alphabetize\ngen:\n${GEN}`,
    },
    goal: "all",
  },
  {
    name: "a plain set that the recipe's shell reads",
    files: { Makefile: `FLAGS = --alphabetize\ngen:\n${SHELL_GEN}` },
    environment: OUTSIDE,
  },
  {
    name: "an exported set that the recipe's shell reads",
    files: { Makefile: `export FLAGS = --alphabetize\ngen:\n${SHELL_GEN}` },
  },
  {
    name: "an unexported set that the recipe's shell reads",
    files: { Makefile: `export FLAGS = --alphabetize\nunexport FLAGS\ngen:\n${SHELL_GEN}` },
    environment: OUTSIDE,
  },
  {
    name: "an exported set that sh -c in a recipe reads",
    files: {
      Makefile:
        "export FLAGS = --alphabetize\ngen:\n\tsh -c 'npx openapi-typescript a.yaml $$FLAGS -it'\n",
    },
  },
];

const OPEN: readonly MakeCase[] = [
  {
    name: "a define of the old flag",
    files: { Makefile: `define FLAGS\n-it\nendef\ngen:\n${GEN}` },
  },
  {
    name: "an eval of an open value",
    files: { Makefile: `FLAGS = --alphabetize\n$(eval FLAGS = $(EXTRA))\ngen:\n${GEN}` },
    environment: EXTRA,
  },
  { name: "an eval of the old flag", files: { Makefile: `$(eval FLAGS = -it)\ngen:\n${GEN}` } },
  {
    name: "a target value of the old flag",
    files: { Makefile: `FLAGS = --alphabetize\ngen: FLAGS = -it\ngen:\n${GEN}` },
  },
  {
    name: "a target append of an open value",
    files: { Makefile: `FLAGS = --alphabetize\ngen: FLAGS += $(EXTRA)\ngen:\n${GEN}` },
    environment: EXTRA,
  },
  {
    name: "a pattern value of the old flag",
    files: {
      Makefile:
        "FLAGS = --alphabetize\n%.ts: FLAGS = -it\nout.ts: a.yaml\n" +
        "\tnpx openapi-typescript $< -o $@ $(FLAGS)\n",
      "a.yaml": "openapi: 3.1.0\n",
    },
    goal: "out.ts",
  },
  {
    name: "an append of an open value",
    files: { Makefile: `FLAGS = --alphabetize\nFLAGS += $(EXTRA)\ngen:\n${GEN}` },
    environment: EXTRA,
  },
  {
    name: "a set in ifeq",
    files: {
      Makefile: `FLAGS = --alphabetize\nifeq ($(CI),1)\nFLAGS = $(CI_FLAGS)\nendif\ngen:\n${GEN}`,
    },
    environment: { CI: "1", CI_FLAGS: "-it" },
  },
  {
    name: "a caller's command line",
    files: {
      Makefile: "all:\n\t$(MAKE) -C api gen FLAGS=-it\n",
      "api/Makefile": `FLAGS = --alphabetize\ngen:\n${GEN}`,
    },
    goal: "all",
    file: "api/Makefile",
  },
  {
    name: "?= under a parent's export",
    files: {
      Makefile: "export FLAGS = -it\nall:\n\t$(MAKE) -C api gen\n",
      "api/Makefile": `FLAGS ?= --alphabetize\ngen:\n${GEN}`,
    },
    goal: "all",
    file: "api/Makefile",
  },
  {
    name: "a shell set from the environment",
    files: { Makefile: "gen:\n\tFLAGS=$$EXTRA; npx openapi-typescript a.yaml $$FLAGS\n" },
    environment: EXTRA,
    blocker: "$$FLAGS",
  },
  {
    name: "?= with the old flag after it",
    files: {
      Makefile: "FLAGS ?= --alphabetize\ngen:\n\tnpx openapi-typescript a.yaml $(FLAGS) -it\n",
    },
    environment: OUTSIDE,
  },
  {
    name: "?= that the recipe's shell reads",
    files: { Makefile: `FLAGS ?= --alphabetize\ngen:\n${SHELL_GEN}` },
    environment: OUTSIDE,
    blocker: "$$FLAGS",
  },
  {
    name: "an exported old flag that the recipe's shell reads",
    files: { Makefile: `export FLAGS = -it\ngen:\n${SHELL_GEN}` },
    blocker: "$$FLAGS",
  },
  {
    name: "a recipe's shell variable that the file does not set",
    files: { Makefile: `gen:\n${SHELL_GEN}` },
    environment: OUTSIDE,
    blocker: "$$FLAGS",
  },
];

const runOf = (binary: string, project: MakeCase, files: Readonly<Record<string, string>>) =>
  makeArguments(binary, {
    files,
    goal: project.goal ?? "gen",
    ...(project.environment === undefined ? {} : { environment: project.environment }),
  }).stdout;

/** A printed argv (`RUN npx [openapi-typescript] [-it]`) as the migration renames it. */
const renamedRun = (printed: string): string =>
  printed.replace(/\[([^\]]*)\]/g, (_, argument: string) => `[${renamedArgument(argument)}]`);

describe("Makefile flag values, against GNU make", () => {
  it.for(KNOWN)("$name renames, and make runs the renamed argv", async (project, context) => {
    const binary = makeFor(context);
    const before = runOf(binary, project, project.files);

    const migrated = await migratedMakefile(project.files, {});

    expect(migrated.allSteps).toEqual([]);
    expect(before).toContain("[openapi-typescript]");
    expect(runOf(binary, project, migrated.files)).toBe(renamedRun(before));
  });

  it.for(OPEN)("$name gives the generator an old flag", (project, context) => {
    expect(runOf(makeFor(context), project, project.files)).toContain(OLD_ARGUMENT);
  });

  it.each(OPEN)("$name blocks the rename with a step", async (project) => {
    const migrated = await migratedMakefile(project.files, {});

    const file = project.file ?? "Makefile";
    expect(migrated.files[file]).toBe(project.files[file]);
    expect(migrated.allSteps).toContainEqual(
      expect.objectContaining({
        kind: "old-name-in-command",
        blockedBy: project.blocker ?? "$(FLAGS)",
      }),
    );
  });
});
