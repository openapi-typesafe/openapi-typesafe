import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the twenty-second review (ADR-048, twenty-fourth review): what a command
 * substitution captures is a value, so the output of an `echo` or `printf` there is read like any
 * value and a command position that runs it gets a step; a runner's placeholder in a command line
 * may hold an old flag; registry questions are data; a recipe's parameters are its own. The
 * unread-file cases are in review-round22-file-cases.test.ts.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });
const OLD_NAME = "old-name-in-command";

/** The project's files and the kinds of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  return { files: result.files, kinds: result.allSteps.map(({ kind }) => kind) };
}

const manifestWith = (scripts: Readonly<Record<string, string>>): string =>
  JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts });

describe("migrateProject and the output of a substitution in round 22", () => {
  // The class guard: each kind of substitution whose output a command position runs.
  it.each([
    ["shell $(…)", "gen.sh", "C=$(echo npx openapi-typescript a.yaml -it)\n$C\n"],
    ["shell backticks", "gen.sh", "C=`printf '%s' 'npx openapi-typescript a.yaml -it'`\n$C\n"],
    [
      "make $(shell)",
      "Makefile",
      "C := $(shell echo npx openapi-typescript a.yaml -it)\ngen:\n\t$(C)\n",
    ],
    [
      "make $(shell) with =",
      "Makefile",
      "C = $(shell printf '%s' 'npx openapi-typescript a.yaml -it')\ngen:\n\t$(C)\n",
    ],
    ["make !=", "Makefile", "C != printf '%s' 'npx openapi-typescript a.yaml -it'\ngen:\n\t$(C)\n"],
    [
      "make override !=",
      "Makefile",
      "override C != echo npx openapi-typescript a.yaml -it\ngen:\n\t$(C)\n",
    ],
    [
      "a just backtick",
      "justfile",
      "c := `printf '%s' 'npx openapi-typescript a.yaml -it'`\ngen:\n    {{c}}\n",
    ],
  ])("migrateProject gives a step for %s that a command runs", async (_, file, text) => {
    const { files, kinds } = await migrated({ [file]: text });

    expect(files[file]).toBe(text);
    expect(kinds).toContain(OLD_NAME);
  });

  it.each([
    [
      "make $(shell) of another program",
      "Makefile",
      "C := $(shell echo npx other a.yaml)\ngen:\n\t$(C) -it\n",
    ],
    ["make $(info)", "Makefile", "gen:\n\t$(info npx openapi-typescript a.yaml -it)\n\t@true\n"],
    ["a plain echo", "gen.sh", "echo 'npx openapi-typescript a.yaml -it' >> NOTES.txt\n"],
  ])("migrateProject keeps %s with no step", async (_, file, text) => {
    const { files, kinds } = await migrated({ [file]: text });

    expect(files[file]).toBe(text);
    expect(kinds).toEqual([]);
  });
});

describe("migrateProject and runner placeholders in round 22", () => {
  it.each([
    ['concurrently -P "npx openapi-typescript a.yaml {1}" -- -it'],
    ['concurrently -P "npx openapi-typescript a.yaml {@}"'],
    ['concurrently --passthrough-arguments "npx openapi-typescript a.yaml {*}" -- -it'],
  ])("migrateProject keeps the generator of a placeholder command line: %s", async (script) => {
    const text = manifestWith({ gen: script });

    const { files, kinds } = await migrated({ "package.json": text });

    expect(files["package.json"]).toContain("npx openapi-typescript a.yaml");
    expect(kinds).toContain(OLD_NAME);
  });
});

describe("migrateProject and package manager questions in round 22", () => {
  it.each([
    ["npm ls openapi-typescript", "npm ls openapi-typesafe"],
    ["npm why openapi-typescript", "npm why openapi-typesafe"],
    ["npm explain openapi-typescript", "npm explain openapi-typesafe"],
    ["pnpm why openapi-typescript", "pnpm why openapi-typesafe"],
  ])("migrateProject renames the package of a question about the tree: %s", async (from, to) => {
    const { files } = await migrated({ "package.json": manifestWith({ q: from }) });

    expect(files["package.json"]).toContain(to);
  });

  it.each([
    ["npm view openapi-typescript version"],
    ["npm info openapi-typescript"],
    ["yarn npm info openapi-typescript"],
  ])("migrateProject keeps a question to the registry as data: %s", async (script) => {
    const { files, kinds } = await migrated({ "package.json": manifestWith({ q: script }) });

    expect(files["package.json"]).toContain(script);
    expect(kinds.filter((kind) => kind === OLD_NAME)).toEqual([]);
  });
});

describe("migrateProject and justfile parameters in round 22", () => {
  it("migrateProject reads a parameter in its own recipe, not another's of that name", async () => {
    const text =
      'gen flags="--immutable":\n    npx openapi-typescript a.yaml {{flags}}\n' +
      'other flags="-it":\n    npx other a.yaml {{flags}}\n';

    const { files, kinds } = await migrated({ justfile: text });

    expect(files.justfile).toContain("npx openapi-typesafe a.yaml {{flags}}");
    expect(kinds).not.toContain(OLD_NAME);
  });

  it("migrateProject reads the recipe's parameter over the file's value of its name", async () => {
    const text =
      'flags := "-it"\ngen flags="--immutable":\n    npx openapi-typescript a.yaml {{flags}}\n';

    const { files } = await migrated({ justfile: text });

    expect(files.justfile).toContain("npx openapi-typesafe a.yaml {{flags}}");
  });

  it("migrateProject still gives a step for an old flag in the recipe's own parameter", async () => {
    const text =
      'gen flags="-it":\n    npx openapi-typescript a.yaml {{flags}}\n' +
      'other flags="--x":\n    npx other a.yaml {{flags}}\n';

    const { kinds } = await migrated({ justfile: text });

    expect(kinds).toContain(OLD_NAME);
  });
});
