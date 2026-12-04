import { describe, expect, it } from "vitest";
import { pathPrefixes } from "../../src/domain/path-prefixes.js";

describe("pathPrefixes", () => {
  const prefixes = pathPrefixes([
    [[], "file"],
    [["jobs", "a"], "job"],
    [["jobs", "a", "steps", 0], "step"],
    [["jobs", "a"], "job again"],
    [["jobs", "0"], "string key"],
  ]);

  it("along gives the entries of each prefix from the top, in the order added", () => {
    expect(prefixes.along(["jobs", "a", "steps", 0, "run"], 5)).toEqual([
      "file",
      "job",
      "job again",
      "step",
    ]);
  });

  it("along stops at `length` keys", () => {
    expect(prefixes.along(["jobs", "a", "steps", 0], 3)).toEqual(["file", "job", "job again"]);
  });

  it("nearest gives the last entry of the longest prefix that has one", () => {
    expect(prefixes.nearest(["jobs", "a", "steps", 1, "run"], 4)).toEqual({ entry: "job again" });
  });

  it("nearest tells a number key from a string key of the same digits", () => {
    expect(prefixes.nearest(["jobs", 0, "x"], 2)).toEqual({ entry: "file" });
  });

  it("nearest gives undefined where no prefix has an entry", () => {
    expect(pathPrefixes<string>([[["a"], "x"]]).nearest(["b"], 1)).toBeUndefined();
  });
});
