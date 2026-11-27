import { describe, expect, it } from "vitest";
import { migrateCommand } from "../../src/domain/command-migration.js";
import { EXPANSION_MASK } from "../../src/domain/expansion-masks.js";
import { oldPackageMention } from "../../src/domain/ignored-sources.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";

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

  it("migrateCommand names a word after a ) that is not a substitution from its start", () => {
    const steps = migrateCommand("(cd x)/openapi-typescript a.yaml", "scripts.gen").manualSteps;

    expect(namedWords(steps).every((word) => word === undefined || !word.includes("cd"))).toBe(
      true,
    );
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
        { kind: "old-name-in-command", location: "Makefile:3", word: "openapi-typescript$$(V)" },
      ]);
    },
  );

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
  it("migrateMakefile gives openapi-typescript$(X)/x no step", () => {
    expect(makefileSteps(recipe("foo openapi-typescript$(X)/x"))).toEqual([]);
  });

  it("migrateJustfile gives openapi-typescript{{X}}/x no step", () => {
    expect(justfileSteps(justRecipe("foo openapi-typescript{{X}}/x"))).toEqual([]);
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
];
const JUST_FORMS = MASKED_FORMS.map((form) => form.replace(/\$\((\w+)\)/g, "{{$1}}"));
const LINE_FORMS = (word: string): string[] => [
  `foo ${word} a.yaml`,
  `sh -c "${word}"`,
  `bash -c '${word} a.yaml' && foo ${word}`,
  `npx ${word} a.yaml -it`,
];
/** What a masked text leaks: the mask character, or the `$_` and `_____` of an older mask. */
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
