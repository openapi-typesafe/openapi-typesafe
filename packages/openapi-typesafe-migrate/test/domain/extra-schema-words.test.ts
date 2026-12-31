import { describe, expect, it } from "vitest";
import type { ExtraSchemaReason } from "../../src/domain/extra-schema-step.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";

/**
 * The words that openapi-typescript 7 took as the value of an option, or ignored, and that
 * openapi-typesafe reads as one schema too many, which stops it.
 */

const RUN = "npx openapi-typescript";

const extraSchemas = (text: string) =>
  migrateCommandLines(text, "gen.sh").manualSteps.flatMap((step) =>
    step.kind === "extra-schema" ? [{ word: step.word, reason: step.reason }] : [],
  );

const unknown = (option: string): ExtraSchemaReason => ({
  kind: "value-of-unknown-option",
  option,
});
const only = (option: string): ExtraSchemaReason => ({
  kind: "schema-after-unknown-option",
  option,
});
const boolean = (option: string): ExtraSchemaReason => ({
  kind: "value-of-boolean-option",
  option,
});
const SECOND: ExtraSchemaReason = { kind: "second-schema" };
const LIST: ExtraSchemaReason = { kind: "list-of-schemas" };

describe("migrateCommandLines and words read as one schema too many", () => {
  it.each<readonly [string, string, ExtraSchemaReason]>([
    ["a.yaml --prettier-config .prettierrc -o x.ts", ".prettierrc", unknown("--prettier-config")],
    ["--prettier-config .prettierrc a.yaml", ".prettierrc", unknown("--prettier-config")],
    ["--prettier-config .prettierrc", ".prettierrc", only("--prettier-config")],
    ["--silent a.yaml -o x.ts", "a.yaml", only("--silent")],
    ["a.yaml https://h.io/b.yaml?v=1 -o x.ts", "https://h.io/b.yaml?v=1", SECOND],
    ["a.yaml https://user:word@h.io/b.yaml", "https://user:word@h.io/b.yaml", SECOND],
    ["a.yaml -p .prettierrc", ".prettierrc", unknown("-p")],
    ["a.yaml --export-type type", "type", boolean("--export-type")],
    ["a.yaml --path-params-as-type true", "true", unknown("--path-params-as-type")],
    ["a.yaml b.yaml", "b.yaml", SECOND],
    ["a.yaml -- b.yaml", "b.yaml", SECOND],
    ["a.yaml --exportType type", "type", SECOND],
    ["a.yaml --no-lint b.yaml", "b.yaml", SECOND],
    ["a.yaml -p true", "true", unknown("-p")],
    ["a.yaml --enum --tsconfig type", "type", unknown("--tsconfig")],
    ["a.yaml --enum=true --tsconfig false", "false", unknown("--tsconfig")],
    ["a.yaml -tz type", "type", unknown("-tz")],
    ["{a,b}.yaml -o x.ts", "b.yaml", SECOND],
    ["https://h/{v1,v2}/x.yaml", "https://h/v2/x.yaml", SECOND],
    ["specs/*.yaml -o x.ts", "specs/*.yaml", LIST],
    ["spec{1..3}.yaml -o x.ts", "spec{1..3}.yaml", LIST],
    ["a.yaml specs/*.yaml", "specs/*.yaml", LIST],
    ["a.yaml --prettier-config conf/*", "conf/*", unknown("--prettier-config")],
  ])("migrateCommandLines of %s gives a step at %s", (argv, word, reason) => {
    expect(extraSchemas(`${RUN} ${argv}`)).toEqual([{ word, reason }]);
  });

  it.each([
    "a.yaml -o x.ts",
    "a.yaml --o x.ts --c redocly.yaml --t",
    "a.yaml --output=x.ts --prettier-config=.prettierrc",
    "a.yaml --export-type true",
    "a.yaml -t false",
    "a.yaml --enum --tsconfig false",
    "a.yaml --enum --tsconfig=x false",
    "a.yaml --enum --no-tsconfig false",
    "a.yaml -o --prettier-config x.ts",
    'a.yaml -o --prettier-config "$OUT"',
    "a.yaml -tz false",
    "a.yaml -o specs/*",
    "'specs/*.yaml'",
    "specs/\\*.yaml",
    "https://example.com/*/a.yaml",
    "https://example.com/a?format=yaml",
    "app/[locale]/a.yaml",
    "'{a,b}.yaml'",
    "a.yaml --prettier-config",
    "a.yaml --prettier-config -o x.ts",
    "--root-types a.yaml",
    "a.yaml --immutable-types --redoc redocly.yaml",
    "a.yaml --support-array-length true",
    "a.yaml -m POST",
    "-- a.yaml -o x.ts --root-types",
  ])("migrateCommandLines of %s gives no such step", (argv) => {
    expect(extraSchemas(`${RUN} ${argv}`)).toEqual([]);
  });

  it("migrateCommandLines names a variable that was the value of an unknown option", () => {
    expect(extraSchemas(`${RUN} a.yaml --prettier-config "$CONFIG"`)).toEqual([
      { word: '"$CONFIG"', reason: unknown("--prettier-config") },
    ]);
  });

  it.each(['a.yaml "$FILE"', "a.yaml $FLAGS", 'a.yaml "$@"', 'a.yaml --unknown "$@"'])(
    "migrateCommandLines of %s does not guess what a variable gives",
    (argv) => {
      expect(extraSchemas(`${RUN} ${argv}`)).toEqual([]);
    },
  );

  it.each(["a.yaml '{1}'", "a.yaml @FILE@", "a.yaml -", "a.yaml ''"])(
    "migrateCommandLines of %s leaves the word to the step at the name",
    (argv) => {
      expect(extraSchemas(`${RUN} ${argv}`)).toEqual([]);
    },
  );

  it("migrateCommandLines names a word of a known variable as the command writes it", () => {
    const argv = 'a.yaml --prettier-config "$C"';

    expect(extraSchemas(`C=.prettierrc\n${RUN} ${argv}\n`)).toEqual([
      { word: '"$C"', reason: unknown("--prettier-config") },
    ]);
  });

  it("migrateCommandLines gives no such step at a run of another program", () => {
    expect(extraSchemas("npx prettier a.yaml b.yaml")).toEqual([]);
  });
});

describe("migrateMakefile and words read as one schema too many", () => {
  /** The words with a step in a recipe that runs the generator with `argv`. */
  const schemasIn = (assignments: readonly string[], argv: string) =>
    migrateMakefile(
      [...assignments, "gen:", `\t${RUN} ${argv}`, ""].join("\n"),
      "Makefile",
    ).manualSteps.flatMap((step) => (step.kind === "extra-schema" ? [step.word] : []));

  const BRANCHES = ["ifeq ($(CI),1)", "SPEC := a.yaml", "else", "SPEC := b.yaml", "endif"];

  it.each([
    ["$^ of several prerequisites", "gen: a.yaml b.yaml", "$^ -o x.ts", ["$^"]],
    ["$(^) of a pattern of files", "gen: $(wildcard *.yaml)", "$(^) -o x.ts", ["$(^)"]],
    ["$^ of rules that make merges", "gen: b.yaml\ngen: a.yaml", "$^", ["$^"]],
    ["$^ of a variable of files", "S := a.yaml b.yaml\ngen: $(S)", "$^", ["$^"]],
    ["$^ of rules that make runs apart", "gen:: b.yaml\ngen:: a.yaml", "$^", []],
    ["$^ of several in a rule run apart", "gen:: a.yaml b.yaml", "$^", ["$^"]],
    ["one file of a pattern", "S = $(firstword $(wildcard s/*.yaml))\ngen:", "$(S)", []],
    ["a count of files", "gen:", "a$(words $(wildcard s/*.yaml)).yaml", []],
    ["a sorted pattern", "S = $(sort $(wildcard s/*.yaml))\ngen:", "$(S)", ["$(S)"]],
    ["a pattern in a folder", "S = $(wildcard $(D)/*.yaml)\ngen:", "$(S)", ["$(S)"]],
    ["$^ of one prerequisite", "gen: a.yaml", "$^ -o x.ts", []],
    ["$^ beside an order-only one", "gen: a.yaml | out", "$^ -o x.ts", []],
    ["$^ of a value it does not know", "gen: $(SPEC)", "$^ -o x.ts", []],
    ["$^ of a pattern rule", "%.ts: %.yaml", "$^ -o $@", []],
    ["$< of several prerequisites", "gen: a.yaml b.yaml", "$< -o x.ts", []],
    ["a pattern of files", "gen:", "$(wildcard s/*.yaml)", ["$(wildcard s/*.yaml)"]],
    ["a variable of a pattern", "S = $(wildcard s/*.yaml)\ngen:", "$(S) -o x.ts", ["$(S)"]],
    ["the test for one file", "gen:", "$(wildcard a.yaml)", []],
  ])("migrateMakefile of %s names what may be several schemas", (_, header, argv, words) => {
    const { manualSteps } = migrateMakefile(`${header}\n\t${RUN} ${argv}\n`, "Makefile");
    const found = manualSteps.flatMap((step) => (step.kind === "extra-schema" ? [step.word] : []));

    expect(found).toEqual(words);
  });

  it("migrateMakefile reports a second schema that one branch of a conditional gives", () => {
    const more = ["ifdef ALL", "SPECS := a.yaml b.yaml", "else", "SPECS := a.yaml", "endif"];

    expect(schemasIn(more, "$(SPECS) -o x.ts")).toEqual(["b.yaml"]);
  });

  it.each([
    ["a value after other text", ["SPEC := api/a.yaml"], "../$(SPEC) -o x.ts"],
    ["a value that branches set", BRANCHES, "$(SPEC) -o x.ts"],
    ["a value that branches set, after other text", BRANCHES, "../$(SPEC) -o x.ts"],
  ])("migrateMakefile reads one schema in %s", (_, assignments, argv) => {
    expect(schemasIn(assignments, argv)).toEqual([]);
  });

  /** Variables that a branch of a conditional sets to one word, and the other to another. */
  const branched = (names: readonly string[], one: string, other: string): string[] =>
    names.flatMap((name) => [
      `ifdef IS_${name}`,
      `${name} := ${one}`,
      "else",
      `${name} := ${other}`,
      "endif",
    ]);
  const namesOf = (count: number): string[] => Array.from({ length: count }, (_, at) => `V${at}`);
  const referencesTo = (names: readonly string[], before = ""): string =>
    names.map((name) => `${before}$(${name})`).join(" ");

  it("migrateMakefile reads each way of an argv once, so words that differ in nothing hide none", () => {
    const flags = namesOf(7);
    const assignments = [
      ...branched(["LAST"], "-o", "--prettier-config"),
      ...branched(flags, "--enum", "--alphabetize"),
    ];
    const argv = `a.yaml $(LAST) x.txt ${referencesTo(flags)}`;

    expect(schemasIn(assignments, argv)).toEqual(["x.txt"]);
  });

  it("migrateMakefile reads an argv of many variables without reading every combination", () => {
    const names = namesOf(24);
    const argv = `a.yaml ${referencesTo(names, "--prettier-config ")}`;

    const found = schemasIn(branched(names, "one.json", "two.json"), argv);

    expect(found).toEqual(names.map((name) => `$(${name})`));
  });

  it("migrateMakefile reports the second schema that a value holds", () => {
    expect(schemasIn(["SPECS := a.yaml b.yaml"], "$(SPECS) -o x.ts")).toEqual(["b.yaml"]);
  });
});
