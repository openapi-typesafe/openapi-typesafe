import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { migratedMakefile } from "../support/gnu-make.js";

/** The settings of APIs in redocly.yaml that openapi-typescript 7 ignored (api-setting-steps.ts). */

const NO_GENERATOR = JSON.stringify({ dependencies: { "openapi-fetch": "^0.17.0" } });

async function settingSteps(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile(files, {});
  return result.allSteps.filter(({ kind }) => kind === "api-settings-apply");
}

/** A Redocly config of one API with these lines under `x-openapi-ts`. */
const config = (...settings: readonly string[]): string =>
  [
    "apis:",
    "  pets@v1:",
    "    root: ./a.yaml",
    "    x-openapi-ts:",
    "      output: ./a.ts",
    ...settings.map((line) => `      ${line}`),
    "",
  ].join("\n");

describe("migrateProject and the settings of APIs in a Redocly config", () => {
  it("migrateProject gives a config with ignored settings one step with their lines", async () => {
    const text = `${config("enum: true", "root-types: false")}  b:\n    x-openapi-ts:\n      enum: true\n`;

    const steps = await settingSteps({ "redocly.yaml": text });

    expect(steps).toEqual([
      {
        kind: "api-settings-apply",
        location: "redocly.yaml:6",
        settings: ["enum", "root-types"],
        alsoLines: [7, 10],
      },
    ]);
    expect(steps.map(manualStepMessage)).toEqual([
      "redocly.yaml:6 (and at lines 7, 10): enum, root-types under x-openapi-ts had no effect in " +
        "openapi-typescript 7, which read only output there; openapi-typesafe applies them, so " +
        "the types may change: remove what you do not want",
    ]);
  });

  it.each([
    ["a config with another name", "conf/openapi-config.yml", config("rootTypes: true")],
    [
      "settings that an alias names",
      "redocly.yaml",
      "x-shared: &shared\n  output: a.ts\n  enum: true\napis:\n  a:\n    x-openapi-ts: *shared\n",
    ],
  ])("migrateProject gives %s a step", async (_, path, text) => {
    expect(await settingSteps({ [path]: text })).toHaveLength(1);
  });

  it.each([
    ["a config with only outputs", { "redocly.yaml": config() }],
    ["settings that nothing reads", { "redocly.yaml": config("silent: 1", "content-never: true") }],
    ["the key in another place", { "a.yaml": "x-openapi-ts:\n  enum: true\n" }],
    ["a config that cannot be read", { "redocly.yaml": `${config("enum: true")}: [` }],
    [
      "a project that does not move the generator",
      { "package.json": NO_GENERATOR, "redocly.yaml": config("enum: true") },
    ],
  ])("migrateProject gives %s no step", async (_, files) => {
    expect(await settingSteps(files as Record<string, string>)).toEqual([]);
  });

  it("migrateProject gives the step where only a kept command runs the generator", async () => {
    const files = {
      "package.json": NO_GENERATOR,
      "gen.sh": "npx openapi-typescript@7 a.yaml -o a.ts\n",
      "redocly.yaml": config("enum: true"),
    };

    expect(await settingSteps(files)).toHaveLength(1);
  });
});
