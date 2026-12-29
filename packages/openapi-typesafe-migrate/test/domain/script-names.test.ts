import { describe, expect, it } from "vitest";
import {
  isExpandedName,
  NamePatterns,
  namePattern,
  patternText,
} from "../../src/domain/script-names.js";

describe("namePattern", () => {
  it.each([
    ["$S", "*"],
    ["types:*", "types:*"],
    [["$", "{P}:gen"].join(""), "*:gen"],
    ["$ROOT/src/index.ts", "*/src/index.ts"],
    ["gen:$(uname -s)-x", "gen:*-x"],
    ["gen-`uname`", "gen-*"],
    ["a:!(b|c)*", "a:*"],
  ])("namePattern keeps the text %s starts and ends with", (name, expected) => {
    expect(isExpandedName(name)).toBe(true);
    expect(patternText(namePattern(name))).toBe(expected);
  });
});

describe("NamePatterns", () => {
  it("matching gives each pattern that may be the name once", () => {
    const patterns = new NamePatterns();
    for (const name of ["$A", "$B", "types:*", "types:*:v1", "lint:*"]) {
      patterns.add(namePattern(name));
    }

    expect(patterns.matching("types:a")).toEqual(["*", "types:*"]);
  });

  it("matching does not let the start and the end of a pattern share text", () => {
    const patterns = new NamePatterns();
    patterns.add(namePattern("gen*gen"));

    expect([patterns.matching("gen"), patterns.matching("gengen")]).toEqual([[], ["gen*gen"]]);
  });
});
