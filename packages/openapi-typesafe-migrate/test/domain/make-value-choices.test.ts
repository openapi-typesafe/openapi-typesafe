import { describe, expect, it } from "vitest";
import { valueChoices } from "../../src/domain/make-value-choices.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";

/** A call of a make function, written with the `$(` the source code would read as its own. */
const call = (body: string): string => ["$(", body, ")"].join("");

describe("valueChoices", () => {
  it("valueChoices gives each argument of an if with a computed condition, or nothing", () => {
    expect(valueChoices(call(`if ${call("CI")},-it,--alphabetize`))).toEqual([
      "",
      "-it",
      "--alphabetize",
    ]);
  });

  it("valueChoices gives the third argument of an if whose condition is empty", () => {
    expect(valueChoices(call("if ,-it,--alphabetize"))).toEqual(["--alphabetize"]);
  });

  it("valueChoices gives the second argument of an if whose condition is plain text", () => {
    expect(valueChoices(`x ${call("if yes,-it,--alphabetize")}`)).toEqual(["x -it"]);
  });

  it("valueChoices gives nothing for an if whose condition is blank and has no third", () => {
    expect(valueChoices(call("if  ,-it"))).toEqual([""]);
  });

  // Regression of round 14: only an if is decided; an or, an and and a strip gave no value.
  it.each([
    ["or", call(`or ${call("X")},-it`)],
    ["and", call("and x,-it")],
    ["strip", call("strip  -it  ")],
  ])("valueChoices gives the old flag among the values of an %s", (_, text) => {
    expect(valueChoices(text)?.some((value) => value.includes("-it"))).toBe(true);
  });
});

describe("migrateMakefile and an if that make decides", () => {
  it("migrateMakefile renames the command whose flags an empty condition leaves new", () => {
    const text = `FLAGS := ${call("if ,-it,--alphabetize")}\ngen:\n\tnpx openapi-typescript a.yaml ${call("FLAGS")}\n`;

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toContain("\tnpx openapi-typesafe a.yaml");
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateMakefile keeps the command whose flags an or may give old", () => {
    const text = `FLAGS := ${call(`or ${call("X")},-it`)}\ngen:\n\tnpx openapi-typescript a.yaml ${call("FLAGS")}\n`;

    const migrated = migrateMakefile(text, "Makefile");

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toHaveLength(1);
  });
});
