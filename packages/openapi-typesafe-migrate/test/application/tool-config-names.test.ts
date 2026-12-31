import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { PACKAGE_RENAMES } from "../../src/domain/package-names.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * Old package names in the configs of tools (tool-config-names.ts): one step for a file, and none
 * for data files that only mention a package.
 */

const KIND = "config-names-package";
const DEPENDENCIES = {
  dependencies: { "openapi-fetch": "^0.17.0" },
  devDependencies: { "openapi-typescript": "^7.0.0", "@biomejs/biome": "^2.0.0" },
};
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** The config steps of a project of a manifest and one file more. */
async function configSteps(path: string, text: string, manifest: object = DEPENDENCIES) {
  const files = { "package.json": json(manifest), [path]: text };
  const result = await migratedMakefile(files, {});
  return result.allSteps.filter(({ kind }) => kind === KIND);
}

const BAN = { rules: { "no-restricted-imports": { paths: { "openapi-fetch": "Use src/api." } } } };
const IGNORED = { ignoreDependencies: ["openapi-typescript"] };
const SCHEMA = "https://tools.example/schema.json";

describe("migrateProject and old names in the configs of tools", () => {
  it.each([
    ["a file that names its schema", "lint.json", json({ $schema: SCHEMA, ...BAN })],
    [
      "a JSON5 file that names its schema",
      ".github/x.json5",
      `{ $schema: '${SCHEMA}',\n a: ['openapi-fetch'] }\n`,
    ],
    [
      "a YAML file that names its schema in a comment",
      "x.yaml",
      `# yaml-language-server: $schema=${SCHEMA}\nignore:\n  - openapi-fetch\n`,
    ],
    ["an rc file", ".oxlintrc.json", json(BAN)],
    ["an rc file with no extension", ".eslintrc", json(BAN)],
    ["a TOML config file", "tool.config.toml", 'ignore = ["openapi-typescript"]\n'],
    [
      "a config whose schema only has the host of the drafts in its path",
      "lint.json",
      json({ $schema: "https://example.com/json-schema.org/lint.json", ignore: ["openapi-fetch"] }),
    ],
    ["a file with the name of a package the project has", "biome.json", json(BAN)],
    ["a file with the name of a package a manifest above has", "web/biome.jsonc", json(BAN)],
  ])("migrateProject gives %s one step", async (_, path, text) => {
    expect(await configSteps(path, text)).toHaveLength(1);
  });

  it.each([
    ["a data file", "data/licenses.json", json({ "openapi-fetch": "MIT" })],
    ["a file with the name of a package the project lacks", "knip.json", json(IGNORED)],
    [
      "a JSON Schema",
      "a.json",
      json({ $schema: "https://json-schema.org/draft-07/schema#", enum: ["openapi-fetch"] }),
    ],
    [
      "a JSON Schema whose draft has no scheme",
      "a.json",
      json({ $schema: "json-schema.org/draft-07/schema#", enum: ["openapi-fetch"] }),
    ],
    ["a spelling dictionary", "cspell.json", json({ $schema: SCHEMA, words: ["openapi-fetch"] })],
    [
      "a text about the package",
      "lint.json",
      json({ $schema: SCHEMA, note: "Use openapi-fetch here" }),
    ],
    [
      "another package that has the name in its own",
      "lint.json",
      json({
        $schema: SCHEMA,
        a: ["openapi-typescript-codegen", "my-openapi-fetch", "src/openapi-fetch/a.ts"],
      }),
    ],
    ["a comment", ".toolrc", "# openapi-fetch\na: 1\n"],
    ["an item in a comment", ".toolrc.yaml", "# - openapi-fetch\na: 1\n"],
    ["a value of several words", ".toolrc.yaml", "note: openapi-fetch is great\n"],
    ["a TypeScript config", "tsconfig.json", json({ $schema: SCHEMA, include: ["openapi-fetch"] })],
  ])("migrateProject gives %s no such step", async (_, path, text) => {
    expect(await configSteps(path, text)).toEqual([]);
  });

  it.each([...PACKAGE_RENAMES.keys()])("migrateProject finds the old name %s", async (name) => {
    expect(await configSteps(".toolrc.json", json({ a: [name] }))).toMatchObject([
      { names: [name] },
    ]);
  });

  it.each([
    "^openapi-fetch$",
    "!openapi-fetch",
    "openapi-fetch/**",
    "(openapi-fetch|swr)",
    "**/node_modules/openapi-fetch/**",
    "npm:openapi-fetch",
    "openapi-fetch@0.17",
    "Import[source.value='openapi-fetch']",
  ])("migrateProject finds the name in the pattern %s", async (pattern) => {
    expect(await configSteps(".toolrc.json", json({ a: [pattern] }))).toHaveLength(1);
  });

  it("migrateProject finds a name with a comment after it", async () => {
    const text = "ignores:\n  - openapi-typescript # generated\n";

    expect(await configSteps(".depcheckrc.yml", text)).toMatchObject([
      { names: ["openapi-typescript"], location: ".depcheckrc.yml:2" },
    ]);
  });

  it("migrateProject names the other lines and packages of a config in one step", async () => {
    const text =
      'ignore:\n  - openapi-fetch\n  - swr\n  - "openapi-typescript"\nopenapi-fetch: off\n';

    const [step] = await configSteps(".toolrc.yaml", text);

    expect(step).toEqual({
      kind: KIND,
      location: ".toolrc.yaml:2",
      names: ["openapi-fetch", "openapi-typescript"],
      alsoLines: [4, 5],
    });
    expect(step === undefined ? "" : manualStepMessage(step)).toBe(
      ".toolrc.yaml:2 (and at lines 4, 5): names openapi-fetch, openapi-typescript in the config " +
        "of a tool; a rule or an entry for an old name stops working without a word, so where it " +
        "means the package, make it name openapi-typesafe-fetch, openapi-typesafe",
    );
  });

  it("migrateProject gives the tool fields of a manifest one step", async () => {
    const manifest = { knip: IGNORED, keywords: ["openapi-fetch"], ...DEPENDENCIES };

    expect(await configSteps("a.md", "", { ...manifest, eslintConfig: BAN })).toEqual([
      expect.objectContaining({
        location: "package.json:4",
        names: ["openapi-typescript", "openapi-fetch"],
      }),
    ]);
  });

  it("migrateProject gives the tool fields of a package.yaml a step", async () => {
    const text = "devDependencies:\n  a: 1\nknip:\n  ignoreDependencies: [openapi-typescript]\n";

    expect(await configSteps("web/package.yaml", text)).toEqual([
      { kind: KIND, location: "web/package.yaml:4", names: ["openapi-typescript"] },
    ]);
  });

  it("migrateProject gives a command in a config its own step alone", async () => {
    const text = json({ $schema: SCHEMA, run: "npx openapi-typescript a.yaml" });

    expect(await configSteps("lint.json", text)).toEqual([]);
  });
});
