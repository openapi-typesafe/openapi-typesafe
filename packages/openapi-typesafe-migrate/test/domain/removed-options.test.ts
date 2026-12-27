import { describe, expect, it } from "vitest";
import { GENERATOR_OPTIONS, REMOVED_OPTIONS } from "../../src/domain/generator-options.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";

/**
 * The options of openapi-typescript 6 that openapi-typesafe removed with no new name (round 27):
 * a run that passes one gets a step that names it and what replaces it.
 */

const removedSteps = (text: string) =>
  migrateCommandLines(text, "gen.sh").manualSteps.filter(({ kind }) => kind === "removed-option");

describe("REMOVED_OPTIONS", () => {
  it("REMOVED_OPTIONS names only options that GENERATOR_OPTIONS reads", () => {
    expect([...REMOVED_OPTIONS.keys()].filter((name) => !GENERATOR_OPTIONS.has(name))).toEqual([]);
  });
});

describe("migrateCommandLines and removed options", () => {
  it.each([
    ["-h", 'npx openapi-typescript a.yaml -h \'{"X":"1"}\' -o x.ts', "redocly-headers"],
    ["--header", 'npx openapi-typescript a.yaml --header "x: 1"', "redocly-headers"],
    ["--auth", 'npx openapi-typescript a.yaml --auth "$TOKEN"', "redocly-headers"],
    ["--headersObject", "npx openapi-typescript a.yaml --headersObject={}", "redocly-headers"],
    ["-m", "npx openapi-typescript a.yaml -m POST", "none"],
    ["--http-method", "npx openapi-typescript a.yaml --http-method POST", "none"],
  ])("migrateCommandLines gives %s a step with what replaces it", (option, text, replacement) => {
    expect(removedSteps(text)).toEqual([
      { kind: "removed-option", location: "gen.sh:1", option, replacement },
    ]);
  });

  it("migrateCommandLines gives a run with no removed option no such step", () => {
    expect(removedSteps("npx openapi-typescript a.yaml -o x.ts --enum")).toEqual([]);
  });

  it("migrateCommandLines gives a step at a run that keeps the old name too", () => {
    expect(removedSteps('npx openapi-typescript a.yaml -m POST "$X"')).toHaveLength(1);
  });
});
