import { describe, expect, it } from "vitest";
import { valueWords } from "../../src/domain/make-value-choices.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";

/** A call of a make function, written with the `$(` the source code would read as its own. */
const call = (body: string): string => ["$(", body, ")"].join("");

/** Each segment as it is written. */
const asWritten = (segment: string): string => segment;

describe("valueWords", () => {
  it("valueWords gives each argument of an if with a computed condition", () => {
    expect(valueWords(call(`if ${call("CI")},-it,--alphabetize`), asWritten)).toBe(
      "-it --alphabetize",
    );
  });

  it("valueWords gives the third argument of an if whose condition is empty", () => {
    expect(valueWords(call("if ,-it,--alphabetize"), asWritten)).toBe("--alphabetize");
  });

  it("valueWords gives the second argument of an if whose condition is plain text", () => {
    expect(valueWords(`x ${call("if yes,-it,--alphabetize")}`, asWritten)).toBe("x -it");
  });

  it("valueWords gives nothing for an if whose condition is blank and has no third", () => {
    expect(valueWords(call("if  ,-it"), asWritten)).toBe("");
  });

  // Regression of round 14: only an if is decided; an or, an and and a strip gave no value.
  it.each([
    ["or", call(`or ${call("X")},-it`)],
    ["and", call("and x,-it")],
    ["strip", call("strip  -it  ")],
  ])("valueWords gives the old flag among the words of an %s", (_, text) => {
    expect(valueWords(text, asWritten)?.split(" ")).toContain("-it");
  });

  // Review round 16: a word glued across a choice is read on each path (round 15 gave up).
  it("valueWords gives the words text glued to a choice spells on each path", () => {
    expect(valueWords(`-${call(`if ${call("X")},it,`)}`, asWritten)).toBe("- -it");
  });

  it("valueWords gives the words of each path where a choice glues its neighbours", () => {
    expect(valueWords(`-i${call(`if ${call("X")}, x ,`)}t`, asWritten)).toBe("-it -i x t");
  });

  it("valueWords gives the ends of each stripped path as its words", () => {
    const value = `x${call(`strip ${call(`if ${call("X")}, a ,b c`)}`)}y`;

    expect(valueWords(value, asWritten)).toBe("xy xay xb cy");
  });

  it("valueWords knows no words where glued choices give more paths than it keeps", () => {
    const glued = Array.from({ length: 6 }, (_, index) => call(`if ${call("X")},${index},x`));

    expect(valueWords(`-${glued.join("")}`, asWritten)).toBeUndefined();
  });

  it("valueWords reads a long run of glued choices in the time of its length", () => {
    const glued = Array.from({ length: 4000 }, () => call(`if ${call("X")},a,`)).join("");

    expect(valueWords(`-${glued}`, asWritten)).toBeUndefined();
  });

  it("valueWords reads a value of many choices in the time of its length", () => {
    const text = Array.from({ length: 4000 }, () => ` ${call(`if ${call("X")},a,b`)}`).join("");

    expect(valueWords(text, asWritten)).toBe("a b");
  });

  it("valueWords reads choices nested thousands deep", () => {
    const depth = 5000;
    const text = `${"$(if $(X),a ".repeat(depth)}b${")".repeat(depth)}`;

    expect(valueWords(text, asWritten)).toBe("a b");
  });

  it("valueWords knows no words where a segment is not known", () => {
    expect(valueWords(`a ${call("FLAGS")}`, () => undefined)).toBeUndefined();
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
