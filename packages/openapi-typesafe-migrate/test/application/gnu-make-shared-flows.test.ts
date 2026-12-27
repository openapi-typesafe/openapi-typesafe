import { describe, expect, it } from "vitest";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of step 5 review round 5 (ADR-048): a value whose shared middle may copy a file
 * into one that a later command runs (`cp x.sh gen.sh; sh gen.sh`), sets a variable from input
 * (`read -r G <<< …`), or changes what a name runs (`hash -p`). GNU make runs each project with
 * stub programs, before and after the migration, with every migrated file: the generator gets
 * the same arguments after, with the new names, other programs the same ones, and the tool
 * gives the steps named. Where the tool gives a step, it changes nothing: the runs are the same.
 */

/** The runs of the generator in an output, with the new names, as the shell gives them. */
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

const SCRIPTS = { "x.sh": "npx openapi-typescript a.yaml -it\n", "gen.sh": "echo hi\n" };

/** A value that copies `x.sh` into `gen.sh` in its middle, then runs `gen.sh`. */
const copied = (copy: string): string => `SETUP = echo a; ${copy}; sh gen.sh\ngen:\n\t$(SETUP)\n`;

/** A value that sets `G` in its middle, then runs `npx $G`. */
const setting = (set: string): string =>
  `SETUP = G=other; ${set}; npx $$G a.yaml -it\ngen:\n\t$(SETUP)\n`;

const CASES: readonly (readonly [string, string, number])[] = [
  ["f-cp", copied("cp x.sh gen.sh"), 0],
  ["f-tee", copied("tee gen.sh < x.sh"), 0],
  ["f-mv", copied("mv x.sh gen.sh"), 0],
  ["f-ln", copied("ln -sf x.sh gen.sh"), 0],
  ["f-dd", copied("dd if=x.sh of=gen.sh 2>/dev/null"), 0],
  ["f-install", copied("install -m 755 x.sh gen.sh"), 0],
  ["f-append", copied("cat x.sh >> gen.sh"), 0],
  ["f-cat", copied("cat x.sh > gen.sh"), 0],
  ["f-env-cp", copied("env A=1 cp x.sh gen.sh"), 0],
  ["f-command-cp", copied("command cp x.sh gen.sh"), 0],
  ["f-xargs", copied("echo x.sh | xargs -I{} cp {} gen.sh"), 0],
  ["f-sh-c", copied("sh -c 'cp x.sh gen.sh'"), 0],
  ["f-bash-c", copied("bash -c 'cp x.sh gen.sh'"), 0],
  ["v-printf-v", setting("printf -v G openapi-typescript"), 2],
  ["v-read", setting("read -r G <<< openapi-typescript"), 2],
  ["v-mapfile", setting("mapfile -t G <<< openapi-typescript"), 2],
  ["v-getopts", setting("getopts G G"), 0],
  ["v-hash", setting("hash -p /bin/echo npx"), 0],
  [
    "cp-read-before",
    "GEN = cp a.yaml b.yaml ; cp a.yaml b.yaml ; npx openapi-typescript\nt:\n\tcat b.yaml; $(GEN) a.yaml -it\n",
    0,
  ],
  [
    "cp-read-after",
    "GEN = cp a.yaml b.yaml ; cp a.yaml b.yaml ; npx openapi-typescript\nt:\n\t$(GEN) a.yaml -it; cat b.yaml\n",
    0,
  ],
];

describe.skipIf(MAKE === undefined)("migrateProject and a value whose middle moves data", () => {
  it.each(CASES)("migrateProject keeps what make runs in %s", async (name, text, stepCount) => {
    const files = { ...SCRIPTS, "a.yaml": "a: 1\n", Makefile: text };
    const goal = name.startsWith("cp-") ? "t" : "gen";
    const before = makeArguments(MAKE ?? "", { files, goal });
    const migrated = await migratedMakefile(files, {});
    const after = makeArguments(MAKE ?? "", { files: { ...files, ...migrated.files }, goal });

    expect({ runs: runsOf(after.stdout, true), steps: migrated.steps.length }).toEqual({
      runs: runsOf(before.stdout, stepCount > 0),
      steps: stepCount,
    });
  });
});
