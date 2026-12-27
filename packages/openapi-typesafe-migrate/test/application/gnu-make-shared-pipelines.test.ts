import { describe, expect, it } from "vitest";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of step 5 review round 4 (ADR-048): a value of three or more pipelines pasted where
 * its middle may depend on the text around it, or the text around a use may change what the
 * middle runs. GNU make runs each file with stub programs, before and after the migration: the
 * generator gets the same arguments after, with the new names, other programs the same ones, and the tool gives the steps
 * named (a word whose program the file sets elsewhere, a line make stops on).
 */

/**
 * The runs of the generator in an output, with the new names: a run of another program keeps
 * its arguments, and text a command prints is left out (the tool renames it as prose).
 */
const runsOf = (output: string, isMigrated: boolean): string[] =>
  output
    .split("\n")
    .filter((line) => line.startsWith("RUN "))
    .map((line) =>
      isMigrated || !line.includes("openapi-typescript")
        ? line
        : line
            .replaceAll("openapi-typescript", "openapi-typesafe")
            .replaceAll(/(?<=[[ ])-it(?=[\] ])/g, "--immutable"),
    );

const FILES = { "env.sh": "", "sub/.keep": "" };

const CASES: readonly (readonly [string, string, number])[] = [
  [
    "s-var-first",
    `SETUP = G=openapi-typescript; echo a; npx $$G a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    1,
  ],
  [
    "s-var-first-other",
    `SETUP = G=other; echo a; npx $$G a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-var-use",
    `SETUP = echo a; npx $$G a.yaml -it; echo b\ngen:\n\tG=openapi-typescript; $(SETUP)\n`,
    1,
  ],
  ["s-var-use-other", `SETUP = echo a; npx $$G a.yaml -it; echo b\ngen:\n\tG=other; $(SETUP)\n`, 0],
  [
    "s-export-first",
    `SETUP = export G=openapi-typescript; echo a; npx $$G a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    1,
  ],
  [
    "s-func-oneshell",
    `.ONESHELL:\nSETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-func-before",
    `.ONESHELL:\nSETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tnpx() { echo skip; }\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-eval-first",
    `SETUP = eval 'npx() { :; }'; echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-source-first",
    `SETUP = . ./env.sh; echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-set-first",
    `SETUP = set -e; echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-exit-first",
    `SETUP = exit 0; echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-exit-use",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\texit 0; $(SETUP)\n`,
    0,
  ],
  [
    "s-trap-first",
    `SETUP = trap 'npx openapi-typescript x -it' EXIT; echo a; echo c; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-in-dq",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tsh -c "$(SETUP)"\n`,
    0,
  ],
  [
    "s-in-subst",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tx=$$($(SETUP))\n`,
    0,
  ],
  [
    "s-in-if",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tif true; then $(SETUP); fi\n`,
    0,
  ],
  [
    "s-open-quote-end",
    `SETUP = echo 'a; echo b; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)'\n`,
    // Round 28: the value is text where the recipe pastes it, but it is left in command shape,
    // so the accounting gives it a step (rc.16 renamed it).
    1,
  ],
  [
    "s-heredoc",
    `.ONESHELL:\nSETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tcat <<EOF\n\t$(SETUP)\n\tEOF\n`,
    0,
  ],
  [
    "s-backslash",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b \\\ngen:\n\t$(SETUP)\n\techo c\n`,
    1,
  ],
  [
    "s-sh",
    `SHELL = /bin/sh\nSETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-flags",
    `.SHELLFLAGS = -ec\nSETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-twice",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP); $(SETUP)\n`,
    0,
  ],
  [
    "s-case",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tcase x in x) $(SETUP);; esac\n`,
    0,
  ],
  [
    "s-pipe-into",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP) | cat\n`,
    0,
  ],
  [
    "s-prefix-word",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\ttime $(SETUP)\n`,
    0,
  ],
  [
    "s-mid-assign-prefix",
    `SETUP = echo a; X=1 npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-mid-npx-c",
    `SETUP = echo a; npx -c 'openapi-typescript a.yaml -it'; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-mid-cd",
    `SETUP = cd sub; echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\t$(SETUP)\n`,
    0,
  ],
  [
    "s-alias-use",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tshopt -s expand_aliases; alias npx=echo; $(SETUP)\n`,
    0,
  ],
  [
    "s-func-use",
    `SETUP = echo a; npx openapi-typescript a.yaml -it; echo b\ngen:\n\tnpx() { :; }; $(SETUP)\n`,
    0,
  ],
];

describe.skipIf(MAKE === undefined)("migrateProject and a value whose middle has context", () => {
  it.each(CASES)("migrateProject keeps what make runs in %s", async (_, text, stepCount) => {
    const files = { ...FILES, Makefile: text };
    const before = makeArguments(MAKE ?? "", { files, goal: "gen" });
    const migrated = await migratedMakefile(files, {});
    const after = makeArguments(MAKE ?? "", {
      files: { ...files, Makefile: migrated.text },
      goal: "gen",
    });

    expect({ runs: runsOf(after.stdout, true), steps: migrated.steps.length }).toEqual({
      runs: runsOf(before.stdout, false),
      steps: stepCount,
    });
  });
});
