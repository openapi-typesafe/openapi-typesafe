import { describe, expect, it } from "vitest";
import type { Finding } from "../../src/domain/argument-findings.js";
import { literalFinding } from "../../src/domain/literal-edits.js";
import { MigrationBugError } from "../../src/domain/migration-bug.js";
import { commandRenamed } from "../support/proven-renames.js";

/**
 * The one guard of the renames of shell findings (step 5 review round 8): an edit whose span
 * holds other text than the token it renames is the step that names the token, whatever span a
 * mapping gave it, so a wrong span never corrupts a file.
 */

const SOURCE = "npx openapi-typescript a.yaml $'-i\\x74' -it";
const FLAG_AT = SOURCE.lastIndexOf("-it");
const ESCAPED_AT = SOURCE.indexOf("-i\\");
const NAME_AT = SOURCE.indexOf("openapi");
const NAME_END = NAME_AT + "openapi-typescript".length;

const flagFinding = (start: number): Finding => ({
  offset: start,
  edit: { start, end: start + 3, text: "--immutable" },
  change: { kind: "flag-renamed", location: "gen.sh:1", from: "-it", to: "--immutable" },
});

describe("literalFinding", () => {
  it("literalFinding keeps a rename whose span holds its token", () => {
    const finding = flagFinding(FLAG_AT);

    expect(literalFinding(finding, SOURCE)).toBe(finding);
  });

  it("literalFinding turns a flag rename over an escape into a split-flag step", () => {
    const found = literalFinding(flagFinding(ESCAPED_AT), SOURCE);

    expect(found).toEqual({
      offset: ESCAPED_AT,
      manualStep: { kind: "split-flag", location: "gen.sh:1", flag: "-it" },
      wordSpan: { start: ESCAPED_AT, end: ESCAPED_AT + 3 },
    });
  });

  it("literalFinding turns a command rename over other text into an old-name step", () => {
    const start = NAME_AT + 1;
    const finding: Finding = {
      offset: start,
      edit: { start, end: NAME_END + 1, text: "openapi-typesafe" },
      change: commandRenamed("gen.sh:1"),
    };

    expect(literalFinding(finding, SOURCE).manualStep).toEqual({
      kind: "old-name-in-command",
      location: "gen.sh:1",
      word: SOURCE.slice(start, NAME_END + 1),
    });
  });

  it("literalFinding keeps a package rename whose span holds the package", () => {
    const finding: Finding = {
      offset: NAME_AT,
      edit: { start: NAME_AT, end: NAME_END, text: "openapi-typesafe" },
      change: {
        kind: "package-name-renamed",
        location: "gen.sh:1",
        from: "openapi-typescript",
        to: "openapi-typesafe",
      },
    };

    expect(literalFinding(finding, SOURCE)).toBe(finding);
  });

  it("literalFinding throws on an edit that renames no shell token", () => {
    const finding: Finding = { offset: 0, edit: { start: 0, end: 3, text: "x" } };

    expect(() => literalFinding(finding, SOURCE)).toThrow(MigrationBugError);
  });

  it("literalFinding keeps a step as it is", () => {
    const finding: Finding = {
      offset: 0,
      manualStep: { kind: "split-flag", location: "gen.sh:1", flag: "-it" },
    };

    expect(literalFinding(finding, SOURCE)).toBe(finding);
  });
});
