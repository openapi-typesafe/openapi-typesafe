import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * Lines that are no rule as written. An earlier version passed over them in silence: a rule
 * head that only an expansion makes (`$(call head,gen)`) left its recipe unread, and a file make
 * stops on ("missing separator", "recipe commences before first target") kept the old name with
 * no word to the user, and so did eval text nested deeper than the tool reads. Here GNU make
 * (`make -n`) runs or stops on each Makefile, and the tool must give a manual step for the
 * generator in it and never edit it.
 */

const GENERATOR = "npx openapi-typescript a.yaml -it";
const RENAMED = "openapi-typesafe";

const CASES: readonly (readonly [string, string])[] = [
  ["a call", `head = $(1): a.yaml\n$(call head,gen)\n\t${GENERATOR}\n`],
  ["a variable", `HEAD = gen: a.yaml\n$(HEAD)\n\t${GENERATOR}\n`],
  ["a colon in a variable", `C = :\ngen$(C) a.yaml\n\t${GENERATOR}\n`],
  ["an unknown variable", `$(HEAD)\n\t${GENERATOR}\n`],
  ["an empty expansion", `E :=\ngen:\n\techo a\n$(E)\n\t${GENERATOR}\n`],
  ["spaces for a tab", `gen:\n    ${GENERATOR}\n`],
  ["a recipe before a rule", `\t${GENERATOR}\ngen:\n\techo a\n`],
  ["a recipe after vpath", `gen:\n\techo a\nvpath %.c a:b\n\t${GENERATOR}\n`],
  ["a line with no separator", `gen:\n\techo a\n${GENERATOR}\n`],
  // The tool reads 16 levels of eval: the text of a call deeper than that is not read.
  ["eval 18 levels deep", `${"$(eval ".repeat(18)}gen: ; ${GENERATOR}${")".repeat(18)}\n`],
];

describe.skipIf(MAKE === undefined)("migrateProject and lines that are no rule as written", () => {
  it.each(CASES)("migrateProject gives a step for a generator after %s", async (_, text) => {
    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    const isRun = run.status === 0 && run.stdout.includes(GENERATOR);
    const isStopped = run.status !== 0;
    const steps = migrated.steps.filter(({ kind }) => kind === "old-name-in-command");
    expect({ isKnown: isRun || isStopped, isRenamed: migrated.text.includes(RENAMED) }).toEqual({
      isKnown: true,
      isRenamed: false,
    });
    expect(steps).toHaveLength(1);
  });
});

/** An eval value read as make leaves it: the step names the whole word the Makefile writes. */
describe.skipIf(MAKE === undefined)("migrateProject and a word of an eval value", () => {
  it("migrateProject names openapi-typescript$$$$(V) of an eval value whole", async () => {
    const text =
      "define T\nG = npx openapi-typescript$$$$(V) a.yaml\nendef\n$(eval $(T))\n" +
      "gen:\n\t$(G)\n";

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain("npx openapi-typescript$(V) a.yaml");
    expect(migrated.text).toBe(text);
    expect(migrated.steps).toEqual([
      expect.objectContaining({ word: "openapi-typescript$$$$(V)" }),
    ]);
  });

  it("migrateProject gives one step for a word that is also a variable's program", async () => {
    const text =
      "define T\nG := npx $$(V)openapi-typescript a.yaml -it\nendef\n$(eval $(T))\n" +
      "gen:\n\t$(G)\n";

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain("openapi-typescript a.yaml -it");
    expect(migrated.steps).toEqual([expect.objectContaining({ word: "$$(V)openapi-typescript" })]);
  });

  // The step named the variable as the shell gets it (`$GEN`), not as the Makefile writes it.
  it("migrateProject names the program variable of a recipe as the Makefile writes it", async () => {
    const text = "export GEN = npx openapi-typescript\ngen:\n\tsh -c '$$GEN a.yaml -it'\n";

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain("sh -c '$GEN a.yaml -it'");
    expect(migrated.steps).toEqual([expect.objectContaining({ variable: "$$GEN" })]);
  });
});
