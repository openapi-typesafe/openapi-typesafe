import { describe, expect, it } from "vitest";
import { oldPackageMention } from "../../src/domain/ignored-makefiles.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import { migrateCommand } from "../../src/domain/script-migration.js";

/**
 * The word a step names is the text the file writes, for every reader and every form: the
 * readers mask expansions, and a masked word must never reach a step.
 */

const recipe = (line: string): string => `gen:\n\t${line}\n`;
const justRecipe = (line: string): string => `gen:\n    ${line}\n`;
const makefileSteps = (text: string): readonly ManualStep[] =>
  migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps;
const justfileSteps = (text: string): readonly ManualStep[] =>
  migrateJustfile(text, "justfile").manualSteps;

/** The word or path a step names, or undefined for a step that names none. */
function namedWord(step: ManualStep): string | undefined {
  switch (step.kind) {
    case "old-name-in-command":
      return step.word;
    case "old-package-file":
      return step.path;
    default:
      return undefined;
  }
}

const namedWords = (steps: readonly ManualStep[]): (string | undefined)[] => steps.map(namedWord);

describe("the word of a step of a Windows path", () => {
  it.each([
    ["$(T)\\openapi-typescript.cmd a.yaml"],
    ["$(ROOT)\\node_modules\\openapi-typescript\\bin\\cli.js a.yaml"],
    ["$(T)\\\\openapi-typescript.cmd a.yaml -it"],
    ["C:\\\\$(T)\\\\openapi-typescript.cmd a.yaml -it"],
  ])("migrateMakefile names %s as the file writes it", (line) => {
    const word = line.split(" ")[0];

    const steps = makefileSteps(recipe(line));

    expect(namedWords(steps)[0]).toBe(word);
  });

  it("migrateJustfile names {{T}}\\openapi-typescript.cmd as the file writes it", () => {
    const steps = justfileSteps(justRecipe("{{T}}\\openapi-typescript.cmd a.yaml"));

    expect(namedWords(steps)).toEqual(["{{T}}\\openapi-typescript.cmd"]);
  });
});

describe("the word of a step after a command substitution", () => {
  it.each([
    ["$(npm bin)/openapi-typescript a.yaml", "$(npm bin)/openapi-typescript"],
    ['sh -c "$(BIN)/openapi-typescript"', "$(BIN)/openapi-typescript"],
    ["$(dirname $(pwd))/openapi-typescript a.yaml", "$(dirname $(pwd))/openapi-typescript"],
  ])("migrateCommand names %s by the whole word", (text, word) => {
    const steps = migrateCommand(text, "scripts.gen").manualSteps;

    expect(namedWords(steps)).toEqual([word]);
  });

  it("migrateCommand names a word after a subshell from the word's own start", () => {
    const text = "a; (cd x)/opt/bin/openapi-typescript a";

    const steps = migrateCommand(text, "scripts.gen").manualSteps;

    expect(namedWords(steps)).toEqual(["/opt/bin/openapi-typescript"]);
  });

  it("migrateCommand names a word whose substitution spans two lines by the whole word", () => {
    const text = "run $(\nx)/opt/bin/openapi-typescript a";

    const steps = migrateCommand(text, "scripts.gen").manualSteps;

    expect(namedWords(steps)).toEqual(["$(\nx)/opt/bin/openapi-typescript"]);
  });

  it("migrateMakefile names a recipe's $$(npm bin)/openapi-typescript with both $", () => {
    const steps = makefileSteps(recipe("$$(npm bin)/openapi-typescript a.yaml"));

    expect(namedWords(steps)).toEqual(["$$(npm bin)/openapi-typescript"]);
  });
});

describe("a shell parameter glued before a name", () => {
  it.each([
    ["$@openapi-typescript", ["$@openapi-typescript"]],
    ["$1openapi-typescript", ["$1openapi-typescript"]],
    ["$_openapi-typescript", []],
    ["$NAME_openapi-typescript", []],
    // The second argument: the first one of an unknown program may run (wrapped-programs.ts).
  ])("migrateCommand reads foo x %s a by the parameter's own end", (word, named) => {
    const steps = migrateCommand(`foo x ${word} a`, "scripts.gen").manualSteps;

    expect(namedWords(steps)).toEqual(named);
  });
});

describe("a name glued to a reference in evaluated text", () => {
  const template = (command: string): string =>
    `define T\ngen:\n\t${command} openapi-typescript$$(V) a.yaml -it\nendef\n$(eval $(T))\n`;

  it.each([["foo"], ["npx"]])(
    "migrateMakefile keeps %s openapi-typescript$$(V) and names it",
    (command) => {
      const text = template(command);

      const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

      expect(migrated.text).toBe(text);
      expect(migrated.manualSteps).toEqual([
        expect.objectContaining({ kind: "old-name-in-command", word: "openapi-typescript$$(V)" }),
      ]);
    },
  );

  it("migrateMakefile keeps foo openapi-typescript$$$$(V), the recipe's $$(V), and names it", () => {
    const text = `define T\ngen:\n\tfoo openapi-typescript$$$$(V) a.yaml\nendef\n$(eval $(T))\n`;

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(text);
    expect(namedWords(migrated.manualSteps)).toEqual(["openapi-typescript$$$$(V)"]);
  });

  // A value in eval text was read one level short: the shell's `(` after `$$` cut the step word.
  // A word that is also the program of a variable once gave a second step at its place.
  it.each([
    ["G = npx openapi-typescript$$$$(V) a.yaml", "openapi-typescript$$$$(V)"],
    ["G := npx $$(V)openapi-typescript a.yaml -it", "$$(V)openapi-typescript"],
  ])("migrateMakefile names the whole word of eval value %s once", (line, word) => {
    const text = `define T\n${line}\nendef\n$(eval $(T))\ngen:\n\t$(G)\n`;

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(text);
    expect(namedWords(migrated.manualSteps)).toEqual([word]);
  });

  it("migrateMakefile names a program variable as the Makefile writes it, $$GEN", () => {
    const text = "export GEN = npx openapi-typescript\ngen:\n\tsh -c '$$GEN a.yaml -it'\n";

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.manualSteps).toEqual([
      {
        kind: "old-name-in-command",
        location: "Makefile:1",
        word: "openapi-typescript",
        calledWith: { location: "Makefile:3", flags: ["-it"] },
      },
      {
        kind: "variable-not-only-generator",
        location: "Makefile:3",
        variable: "$$GEN",
        flags: ["-it"],
        keptAt: "Makefile:1",
      },
    ]);
  });

  // Blanks before the run once parted it from the name, which was then renamed (round 7, the
  // differential fuzz).
  it.each([
    ["npx openapi-typescript$$$$V a.yaml -it", "openapi-typescript$$$$V"],
    ['npx "openapi-typescript"$$$$V a.yaml -it', '"openapi-typescript"$$$$V'],
  ])("migrateMakefile keeps eval text %s, glued to a $$ run, and names it", (line, word) => {
    const text = `define T\ngen:\n\t${line}\nendef\n$(eval $(T))\n`;

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(text);
    expect(namedWords(migrated.manualSteps)).toEqual([word]);
  });

  // Eval leaves `$$V`, the recipe gives the shell `'openapi-typescript$V'`, and single quotes
  // keep the `$`: GNU make 4.4.1 and bash run the program `openapi-typescript$V`.
  it("migrateMakefile leaves eval text npx 'openapi-typescript$$$$V' alone: its $ is literal", () => {
    const text =
      "define T\ngen:\n\tnpx 'openapi-typescript$$$$V' a.yaml -it\nendef\n$(eval $(T))\n";

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(text);
    expect(namedWords(migrated.manualSteps)).toEqual([]);
  });

  // An escaped line break continues the logical line, so the reference closes on the next one.
  it.each([
    [
      "eval text",
      "define T\ngen:\n\tnpx openapi-typescript$$$$(V\\\nX) a.yaml -it\nendef\n$(eval $(T))\n",
    ],
    ["a recipe", "gen:\n\tnpx openapi-typescript$(V\\\nX) a.yaml -it\n"],
  ])("migrateMakefile reads a reference of %s over an escaped line break", (_, text) => {
    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(text);
    expect(namedWords(migrated.manualSteps)).toHaveLength(1);
    expect(namedWords(migrated.manualSteps)[0]).toMatch(/^openapi-typescript\$+\(V\\\nX\)$/);
  });

  it("migrateMakefile reads the lines after a reference that eval text leaves open", () => {
    const text = [
      "define T",
      "gen:",
      "\tfoo openapi-typescript$$(V a.yaml",
      "\tnpx openapi-typescript b.yaml -it",
      "endef",
      "$(eval $(T))",
      "",
    ].join("\n");

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text.split("\n")[3]).toBe("\tnpx openapi-typesafe b.yaml --immutable");
  });

  // A close on a later line, or one that closes no reference, once ended the reference and
  // masked the generator line between (round 7, finding 1).
  it.each([
    ["the shell's $(…) on the line after", ["\techo $$$$(echo b)"]],
    ["a quoted ) on a later line", ['\techo ")"', "\techo b"]],
  ])("migrateMakefile renames the line after a glued open reference with %s", (_, after) => {
    const text = [
      "define T",
      "gen:",
      '\techo a$$$$(echo "(")',
      "\tnpx openapi-typescript a.yaml -it",
      ...after,
      "endef",
      "$(eval $(T))",
      "",
    ].join("\n");

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text.split("\n")[3]).toBe("\tnpx openapi-typesafe a.yaml --immutable");
    expect(migrated.manualSteps).toEqual([]);
  });

  it.each([
    ["a run inside the masked reference", "npx openapi-typescript$$$$(V$$$$X) a.yaml -it"],
    ["a nested reference", "npx openapi-typescript$$(a$$$$(b)) a.yaml -it"],
  ])("migrateMakefile names the word of %s and renames the next eval line", (_, line) => {
    const text = `define T\ngen:\n\t${line}\n\tnpx openapi-typescript b.yaml -it\nendef\n$(eval $(T))\n`;

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text.split("\n")[3]).toBe("\tnpx openapi-typesafe b.yaml --immutable");
    expect(namedWords(migrated.manualSteps)).toEqual([line.split(" ")[1]]);
  });

  it("migrateMakefile keeps a recipe's npx openapi-typescript$(V) and names it", () => {
    const text = recipe("npx openapi-typescript$(V) a.yaml -it");

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(text);
    expect(namedWords(migrated.manualSteps)).toEqual(["openapi-typescript$(V)"]);
  });
});

describe("a package file under an expanded folder", () => {
  it.each([
    ["./$(NM)/openapi-typescript/bin/cli.js"],
    ['"$(NM)"/openapi-typescript/bin/cli.js'],
    ["$(NM)/openapi-typescript/bin/cli.js"],
  ])("migrateMakefile gives %s one step of the same kind", (word) => {
    const steps = makefileSteps(recipe(`${word} a`));

    expect(steps).toEqual([{ kind: "old-name-in-command", location: "Makefile:2", word }]);
  });

  it("migrateJustfile gives {{NM}}/openapi-typescript/bin/cli.js the same step", () => {
    const word = "{{NM}}/openapi-typescript/bin/cli.js";

    const steps = justfileSteps(justRecipe(`${word} a`));

    expect(steps).toEqual([{ kind: "old-name-in-command", location: "justfile:2", word }]);
  });
});

describe("a name followed by a reference and a slash", () => {
  // A recipe follows the shell script policy (ADR-048 step 4): `foo openapi-typescript$X/x` of
  // gen.sh gets the same step, since the folder is the old package's when the value is empty.
  it("migrateMakefile gives openapi-typescript$(X)/x a step, as a shell script does", () => {
    const word = "openapi-typescript$(X)/x";

    expect(makefileSteps(recipe(`foo ${word}`))).toEqual([
      { kind: "old-name-in-command", location: "Makefile:2", word },
    ]);
  });

  // ADR-015: the folder may be the old package's when `X` is empty; the policy reads its parts.
  it("migrateJustfile gives openapi-typescript{{X}}/x a step", () => {
    const word = "openapi-typescript{{X}}/x";

    const steps = justfileSteps(justRecipe(`foo ${word}`));

    expect(steps).toEqual([{ kind: "old-name-in-command", location: "justfile:2", word }]);
  });
});

/** Words in every form the readers mask, each with what may come before and after it. */
const MASKED_FORMS = [
  "$(B)/openapi-typescript",
  "$(B)openapi-typescript",
  "openapi-typescript$(V)",
  ["${", "B}/openapi-typescript"].join(""),
  "$$X/openapi-typescript",
  "$$(npm bin)/openapi-typescript",
  "$(B)\\openapi-typescript.cmd",
  "$(NM)/openapi-typescript/bin/cli.js",
  '"$(B)"/openapi-typescript',
  "'$(B)'/openapi-typescript",
  "$(call F,x)/openapi-typescript",
  "openapi-typescript$$(V)",
  "openapi-typescript`v`",
  ["openapi-typescript$${", "V}"].join(""),
  "`npm bin`/openapi-typescript",
  "$$(X)openapi-typescript",
  "`X`openapi-typescript",
  "'openapi-fetch'$(V)",
  'ope"napi-typescript"',
];
const JUST_FORMS = MASKED_FORMS.map((form) => form.replace(/\$\((\w+)\)/g, "{{$1}}"));
const LINE_FORMS = (word: string): string[] => [
  `foo ${word} a.yaml`,
  `sh -c "${word}"`,
  `bash -c '${word} a.yaml' && foo ${word}`,
  `npx ${word} a.yaml -it`,
];
/** What a masked text leaks: the mask character, or the `$_` and `_____` of an older mask. */
/** The character the deleted expansion masks wrote (ADR-048 step 5), and the older masks. */
const EXPANSION_MASK = "\uE000";
const MASK_LEAK_RE = new RegExp(`${EXPANSION_MASK}|\\$_|_{5}`);

describe("the steps of every reader name no masked text", () => {
  const makefileTexts = MASKED_FORMS.flatMap(LINE_FORMS).map(recipe);
  const justfileTexts = JUST_FORMS.flatMap(LINE_FORMS).map(justRecipe);
  const ignoredTexts = MASKED_FORMS.map((form) => `GEN := ${form} a.yaml\n`);

  it.each(makefileTexts)("migrateMakefile leaks no mask for %j", (text) => {
    expect(JSON.stringify(makefileSteps(text))).not.toMatch(MASK_LEAK_RE);
  });

  it.each(justfileTexts)("migrateJustfile leaks no mask for %j", (text) => {
    expect(JSON.stringify(justfileSteps(text))).not.toMatch(MASK_LEAK_RE);
  });

  it.each(ignoredTexts)("oldPackageMention leaks no mask for %j", (text) => {
    expect(JSON.stringify(oldPackageMention(".env", text) ?? null)).not.toMatch(MASK_LEAK_RE);
  });

  it("the forms give steps, so the check reads named words", () => {
    const named = makefileTexts.flatMap((text) => namedWords(makefileSteps(text)));

    expect(named.filter((word) => word !== undefined).length).toBeGreaterThan(MASKED_FORMS.length);
  });
});
