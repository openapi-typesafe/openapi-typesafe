import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * Lines that are no rule as written. An earlier version passed over them in silence: a rule
 * head that only an expansion makes (`$(call head,gen)`) left its recipe unread, and a file make
 * stops on ("missing separator", "recipe commences before first target") kept the old name with
 * no word to the user, and so did eval text nested deeper than the tool reads. Here GNU make
 * (`make -n`) runs or stops on each Makefile, and the tool must give a manual step for the
 * generator in it and never edit it: the step names the renames that reading it would make.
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
    const steps = migrated.steps.filter(({ kind }) => kind === "uncertain-make-text");
    expect({ isKnown: isRun || isStopped, isRenamed: migrated.text.includes(RENAMED) }).toEqual({
      isKnown: true,
      isRenamed: false,
    });
    expect(steps).toEqual([
      expect.objectContaining({
        renames: [
          { from: "openapi-typescript", to: RENAMED },
          { from: "-it", to: "--immutable" },
        ],
      }),
    ]);
  });
});

/**
 * Uncertain text is read by the shared shell path, so what it decides elsewhere it decides there,
 * only as a step: a variable's flag, a name split by a reference or by a line join. An earlier
 * version looked only for whole old names there, and lost these in silence.
 */
const HEAD = "head = $(1):\n$(call head,gen)\n";
const DEEP = 18;
const deep = (recipe: string): string =>
  `${"$(eval ".repeat(DEEP)}gen: ; ${recipe}${")".repeat(DEEP)}\n`;
const SHAPES: readonly (readonly [string, string, string])[] = [
  [
    "a variable's flag after a call",
    `G = npx openapi-typescript\n${HEAD}\t$(G) a.yaml -it\n`,
    "-it",
  ],
  [
    "a variable's flag after an unknown prefix",
    "G = npx openapi-typescript\nP = >\n.RECIPEPREFIX := $(P)\ngen:\n> $(G) a.yaml -it\n",
    "-it",
  ],
  ["a split name after a call", `A = openapi\n${HEAD}\tnpx $(A)-typescript a.yaml\n`, "$(A)"],
  ["a joined name after a call", `${HEAD}\tnpx openapi-types\\\n\tcript a.yaml\n`, "types"],
  [
    "a split name past the eval depth",
    `A = openapi\n${deep("npx $(A)-typescript a.yaml")}`,
    "$(A)",
  ],
  [
    "a variable's flag past the eval depth",
    `G = npx openapi-typescript\n${deep("$(G) a.yaml -it")}`,
    "-it",
  ],
];

describe.skipIf(MAKE === undefined)("migrateProject and the shapes of uncertain text", () => {
  it.each(SHAPES)("migrateProject gives a step for %s", async (_, text, named) => {
    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    const last = text.trimEnd().split("\n").at(-1) ?? "";
    expect({ status: run.status, isRun: run.stdout.includes("npx openapi-types") }).toEqual({
      status: 0,
      isRun: true,
    });
    expect(migrated.text).toContain(last);
    expect(JSON.stringify(migrated.steps)).toContain(JSON.stringify(named).slice(1, -1));
  });
});

/**
 * A line indented with spaces after a rule is no recipe line: make expands it as a line of the
 * Makefile and reads the value as a rule head with a recipe after `;`, or stops on it. An earlier
 * version read such a line only when it held no reference: it renamed the variable's value and
 * kept `-it` after `$(GEN)` with no word to the user, while the tab recipe line renames both.
 */
describe.skipIf(MAKE === undefined)(
  "migrateProject and a computed line indented with spaces",
  () => {
    it("migrateProject gives a step for the flags after a variable there", async () => {
      const text = "GEN = npx openapi-typescript\ngen:\n    $(GEN) a.yaml -it\n";

      const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(run.stderr).toContain("missing separator");
      expect(migrated.text).toContain("    $(GEN) a.yaml -it\n");
      expect(migrated.steps).toEqual([
        expect.objectContaining({
          kind: "uncertain-make-text",
          cause: "computed-line",
          renames: [{ from: "-it", to: "--immutable" }],
        }),
      ]);
    });
  },
);

/**
 * The levels of eval the tool reads end at a boundary, where one span must get one outcome: the
 * text of the last level read is read and renamed, and only the calls inside it are uncertain.
 * An earlier version also took the last level's text as uncertain: a rename and a step at once.
 */
describe.skipIf(MAKE === undefined)("migrateProject and the last level of eval it reads", () => {
  it.each([16, 17])(
    "migrateProject renames the generator %i levels of eval deep",
    async (depth) => {
      const text = `${"$(eval ".repeat(depth)}gen: ; ${GENERATOR}${")".repeat(depth)}\n`;

      const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(run.stdout).toContain(GENERATOR);
      expect(migrated.text).toContain(`${RENAMED} a.yaml --immutable`);
      expect(migrated.steps).toEqual([]);
    },
  );

  // An eval call past the depth read expands to empty text, so make glues the halves of the
  // name; an earlier version cut the text at the call, and the halves never met: no step.
  it("migrateProject gives a step for a name an eval call splits past the depth read", async () => {
    const glued = "npx openapi-$(eval X=1)typescript a.yaml -it";
    const text = `${"$(eval ".repeat(18)}gen: ; ${glued}${")".repeat(18)}\n`;

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.stdout).toContain(GENERATOR);
    expect(migrated.text).toBe(text);
    expect(migrated.steps).toEqual([
      expect.objectContaining({ word: "openapi-$(eval X=1)typescript" }),
    ]);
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
    expect(migrated.steps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", location: "Makefile:1" }),
      expect.objectContaining({ variable: "$$GEN", keptAt: "Makefile:1" }),
    ]);
  });
});

/**
 * A recipe line indented by spaces: make rejects it ("missing separator") and runs nothing. An
 * earlier version gave its step the reason of a computed rule head or a recipe prefix.
 */
describe.skipIf(MAKE === undefined)("migrateProject and a line make rejects", () => {
  it("migrateProject names the line make rejects as the cause of its step", async () => {
    const text = "gen:\n    npx openapi-typescript a.yaml\n";

    const run = makeDryRun(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("missing separator");
    expect(migrated.steps).toEqual([
      expect.objectContaining({ kind: "uncertain-make-text", cause: "rejected-line" }),
    ]);
  });
});
