import { describe, expect, it } from "vitest";
import {
  type DocumentPath,
  type DocumentPlace,
  placeBelow,
  TOP_PLACE,
} from "../../src/domain/config-tree.js";
import { pathPrefixes } from "../../src/domain/path-prefixes.js";

const placeOf = (path: DocumentPath): DocumentPlace =>
  path.reduce<DocumentPlace>(placeBelow, TOP_PLACE);

describe("pathPrefixes", () => {
  const prefixes = pathPrefixes([
    [[], "file"],
    [["jobs", "a"], "job"],
    [["jobs", "a", "steps", 0], "step"],
    [["jobs", "a"], "job again"],
    [["jobs", "0"], "string key"],
  ]);

  it("alongPlace gives the entries of each prefix from the top, in the order added", () => {
    expect(prefixes.alongPlace(placeOf(["jobs", "a", "steps", 0, "run"]))).toEqual([
      "file",
      "job",
      "job again",
      "step",
    ]);
  });

  it("alongPlace gives the entries of the place itself and of a place below a known one", () => {
    const steps = placeOf(["jobs", "a", "steps"]);

    expect(prefixes.alongPlace(steps)).toEqual(["file", "job", "job again"]);
    expect(prefixes.alongPlace(placeBelow(steps, 0))).toEqual(["file", "job", "job again", "step"]);
  });

  it("alongPlace gives no entries where nothing is added", () => {
    expect(pathPrefixes<string>([[["a"], "x"]]).alongPlace(placeOf(["b"]))).toEqual([]);
  });

  it("nearestAbove gives the last entry of the longest prefix above the place that has one", () => {
    expect(prefixes.nearestAbove(placeOf(["jobs", "a", "steps", 1, "run"]))).toEqual({
      entry: "job again",
    });
  });

  it("nearestAbove leaves out the place itself and reads a known parent again", () => {
    const step = placeOf(["jobs", "a", "steps", 0]);

    expect(prefixes.nearestAbove(step)).toEqual({ entry: "job again" });
    expect(prefixes.nearestAbove(placeBelow(step, "run"))).toEqual({ entry: "step" });
  });

  it("nearestAbove gives an undefined entry as an entry", () => {
    const unknown = pathPrefixes<string | undefined>([
      [["a"], "x"],
      [["a", "b"], undefined],
    ]);

    expect(unknown.nearestAbove(placeOf(["a", "b", "c"]))).toEqual({ entry: undefined });
  });

  it("nearestAbove tells a number key from a string key of the same digits", () => {
    expect(prefixes.nearestAbove(placeOf(["jobs", 0, "x"]))).toEqual({ entry: "file" });
  });

  it("nearestAbove gives undefined where no prefix has an entry, and at the top", () => {
    const one = pathPrefixes<string>([[["a"], "x"]]);

    expect([one.nearestAbove(placeOf(["b", "c"])), prefixes.nearestAbove(TOP_PLACE)]).toEqual([
      undefined,
      undefined,
    ]);
  });
});
