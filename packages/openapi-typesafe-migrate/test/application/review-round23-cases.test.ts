import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the twenty-third review (ADR-048, twenty-fifth review): a justfile default is a
 * value read through value nodes; a placeholder glued to text is an unknown word; a nested make
 * substitution and the automatic variables are read as values; npm questions are data. The
 * file cases (shell-run files, array commands, `$GITHUB_OUTPUT`) are in
 * review-round23-file-cases.test.ts.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });
const OLD_NAME = "old-name-in-command";
const LEFT = "old-name-left";

/** The project's files and the kinds of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  return { files: result.files, kinds: result.allSteps.map(({ kind }) => kind) };
}

const manifestWith = (scripts: Readonly<Record<string, string>>): string =>
  JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts });

describe("migrateProject and justfile defaults in round 23", () => {
  // The class guard: each form of default whose value holds an old flag.
  it.each([
    ["a variable", 'f := "-it"\ngen flags=f:\n    npx openapi-typescript a.yaml {{flags}}\n'],
    ["an earlier parameter", 'gen a="-it" flags=a:\n    npx openapi-typescript a.yaml {{flags}}\n'],
    ["a concatenation", 'gen flags=("-" + "it"):\n    npx openapi-typescript a.yaml {{flags}}\n'],
    [
      "a variable joined to text",
      'f := "-i"\ngen flags=(f + "t"):\n    npx openapi-typescript a.yaml {{flags}}\n',
    ],
    [
      "a chain of variables",
      'a := "-it"\nb := a\ngen flags=b:\n    npx openapi-typescript a.yaml {{flags}}\n',
    ],
    [
      "a variadic default",
      'f := "-it"\ngen +flags=f:\n    npx openapi-typescript a.yaml {{flags}}\n',
    ],
  ])("migrateProject gives a step for a default that is %s", async (_, text) => {
    const { files, kinds } = await migrated({ justfile: text });

    expect(files.justfile).toBe(text);
    expect(kinds).toContain(OLD_NAME);
  });

  it("migrateProject renames a recipe whose default variable holds a safe flag", async () => {
    const text = 'f := "--immutable"\ngen flags=f:\n    npx openapi-typescript a.yaml {{flags}}\n';

    const { files, kinds } = await migrated({ justfile: text });

    expect(files.justfile).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
    expect(kinds).toEqual([]);
  });
});

describe("migrateProject and runner placeholders in round 23", () => {
  // The class guard: a placeholder glued to text gives a word the tool cannot know.
  it.each([
    ['"npx openapi-typescript a.yaml --{1}" -- immutable-types'],
    ['"npx openapi-typescript a.yaml -{1}" -- it'],
    ['"npx openapi-typescript a.yaml x{1}" -- -it'],
    ['"npx openapi-typescript a.yaml --x={1}" -- -it'],
  ])("migrateProject gives a step for the glued placeholder in %s", async (args) => {
    const manifest = manifestWith({ gen: `concurrently -P ${args}` });

    const { kinds } = await migrated({ "package.json": manifest });

    expect(kinds).toContain(OLD_NAME);
  });

  it("migrateProject renames a placeholder line with a safe passed flag", async () => {
    const gen = 'concurrently -P "npx openapi-typescript a.yaml {1}" -- --alphabetize';

    const { files, kinds } = await migrated({ "package.json": manifestWith({ gen }) });

    expect(files["package.json"]).toContain("npx openapi-typesafe a.yaml {1}");
    expect(kinds).toEqual([]);
  });

  // Stage (c): with no -P, `{1}` is text the generator gets after the spec, which is no plain
  // path, so the argv rule gives it no role (another tool may fill it, as `@FLAGS@`).
  it("migrateProject gives a step for a placeholder line with no -P", async () => {
    const gen = 'concurrently "npx openapi-typescript a.yaml {1}"';

    const { files, kinds } = await migrated({ "package.json": manifestWith({ gen }) });

    expect(files["package.json"]).toContain("npx openapi-typescript a.yaml {1}");
    expect(kinds).toEqual([OLD_NAME]);
  });
});

describe("migrateProject and make substitutions in round 23", () => {
  it.each([
    [
      "a nested $(shell)",
      "C := $(shell echo $(shell echo npx) openapi-typescript)\ngen:\n\t$(C) -it\n",
    ],
    ["!= with a make variable", "N := npx\nC != echo $(N) openapi-typescript\ngen:\n\t$(C) -it\n"],
  ])("migrateProject gives a step for %s", async (_, text) => {
    const { files, kinds } = await migrated({ Makefile: text });

    expect(files.Makefile).toBe(text);
    expect(kinds).toContain(OLD_NAME);
  });

  // The class guard: each automatic variable that names the old package runs it.
  it.each([
    ["$<", "gen: openapi-typescript\n\tnpx $< a.yaml\n"],
    ["$^", "gen: openapi-typescript\n\tnpx $^ a.yaml\n"],
    ["$* of a pattern rule", "run-%:\n\tnpx $* a.yaml\nall: run-openapi-typescript\n"],
    ["$(<F)", "gen: openapi-typescript\n\tnpx $(<F) a.yaml\n"],
  ])("migrateProject gives a step for %s", async (_, text) => {
    const { kinds } = await migrated({ Makefile: text });

    expect(kinds).toContain(LEFT);
  });

  it("migrateProject reads $< of another prerequisite as a file", async () => {
    const text = "gen: x.yaml\n\tnpx openapi-typescript $< --immutable\nx.yaml:\n\t@true\n";

    const { files } = await migrated({ Makefile: text });

    expect(files.Makefile).toContain("npx openapi-typesafe $< --immutable");
  });
});

describe("migrateProject and npm questions in round 23", () => {
  it.each(["outdated", "docs", "repo", "bugs", "home", "fund", "pack", "search"])(
    "migrateProject reads npm %s of the old package as data",
    async (subcommand) => {
      const manifest = manifestWith({ x: `npm ${subcommand} openapi-typescript` });

      const { kinds } = await migrated({ "package.json": manifest });

      expect(kinds).not.toContain(OLD_NAME);
    },
  );
});
