import { describe, expect, it } from "vitest";
import {
  type DocumentPath,
  type DocumentPlace,
  keyAbove,
  ownerKey,
  ownerKeyOf,
  pathOf,
  placeBelow,
  placedValue,
  TOP_PLACE,
  unreadableConfig,
} from "../../src/domain/config-documents.js";

const placeOf = (path: DocumentPath): DocumentPlace =>
  path.reduce<DocumentPlace>(placeBelow, TOP_PLACE);

const OWNER_KEYS: readonly (readonly [DocumentPath, string | undefined])[] = [
  [["run"], "run"],
  [["jobs", "gen", "steps", 0, "run"], "run"],
  [["script", 0], "script"],
  [["script", 1, 0], "script"],
  [[0, 1], undefined],
  [[], undefined],
];

describe("ownerKey", () => {
  it.each(OWNER_KEYS)("ownerKey of %j is %s", (path, key) => {
    expect(ownerKey(path)).toBe(key);
  });

  it.each(OWNER_KEYS)("ownerKeyOf the place of %j is %s", (path, key) => {
    expect(ownerKeyOf(placedValue({}, placeOf(path)))).toBe(key);
  });
});

describe("document places", () => {
  it("pathOf gives the keys of a place from the top", () => {
    expect(pathOf(placeOf(["jobs", "gen", 0, "run"]))).toEqual(["jobs", "gen", 0, "run"]);
  });

  it.each([
    [["a", "b", "c"], 0, "c"],
    [["a", "b", "c"], 2, "a"],
    [["a", "b", "c"], 3, undefined],
    [[], 0, undefined],
  ] as const)("keyAbove the place of %j by %d is %s", (path, levels, key) => {
    expect(keyAbove(placeOf(path), levels)).toBe(key);
  });

  it("a place keeps the first four keys of its path", () => {
    expect(placeOf(["a", 0, "b", 1, "c", 2]).head).toEqual(["a", 0, "b", 1]);
    expect(placeOf(["a", 0]).head).toEqual(["a", 0]);
  });

  it.each([
    [["job", "script", 0], ["job"]],
    [["job", "script", 0, "x"], ["job"]],
    [["script", 0], []],
    [
      ["job", "script", 1, 0, 1],
      ["job", "script", 1],
    ],
    [[0], undefined],
    [["job", "image"], undefined],
  ] as const)("the list holder of %j is at %j", (path, holder) => {
    const found = placeOf(path).listHolder;

    expect(found && pathOf(found)).toEqual(holder);
  });

  it("placedValue builds the path once, when it is first read", () => {
    const value = placedValue({ value: "x" }, placeOf(["a", 0]));

    const first = value.path;

    expect([value.value, first]).toEqual(["x", ["a", 0]]);
    expect(value.path).toBe(first);
  });
});

describe("unreadableConfig", () => {
  it("unreadableConfig reports a config that names an original package", () => {
    expect(unreadableConfig("{\n openapi-typescript", 3)).toEqual({
      text: "{\n openapi-typescript",
      changes: [],
      manualSteps: [{ kind: "config-unreadable", position: { line: 2, column: 2 } }],
    });
  });

  // A name with an escape is decoded only by a parser that reads the text, so it may be there.
  it("unreadableConfig reports a config that names the generator with an escape", () => {
    expect(unreadableConfig('a: [\n "npx openapi-\\x74ypescript"', 3).manualSteps).toEqual([
      { kind: "config-unreadable", position: { line: 1, column: 4 } },
    ]);
  });

  it("unreadableConfig reports a config without a place when the parser gives none", () => {
    expect(unreadableConfig("openapi-fetch", undefined).manualSteps).toEqual([
      { kind: "config-unreadable", position: undefined },
    ]);
  });

  it("unreadableConfig leaves a config that names no original package", () => {
    expect(unreadableConfig("{ broken", 2)).toEqual({
      text: "{ broken",
      changes: [],
      manualSteps: [],
    });
  });
});
