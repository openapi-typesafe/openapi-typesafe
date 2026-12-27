import { describe, expect, it } from "vitest";
import type { TemplateShape } from "../../../../src/application/transform/document/template-key-match.js";
import {
  KeyIndex,
  LeadingIds,
  LiteralIds,
} from "../../../../src/application/transform/footer/template-key-index.js";
import { segmentsOf } from "../../../../src/application/transform/footer/template-segments.js";

/** The index of a key against the literal and leading texts, whose ids follow their order. */
function indexOf(key: TemplateShape, literals: string[], leadings: string[]): KeyIndex {
  const literalIds = new LiteralIds();
  const leadingIds = new LeadingIds();
  for (const text of literals) {
    literalIds.idOf(text);
  }
  for (const text of leadings) {
    leadingIds.idOf(text);
  }
  return new KeyIndex(segmentsOf(key), literalIds, leadingIds);
}

describe("LiteralIds", () => {
  it("idOf of a text seen before returns its first id", () => {
    const ids = new LiteralIds();

    const first = [ids.idOf("a"), ids.idOf("b"), ids.idOf("a")];

    expect(first).toEqual([0, 1, 0]);
    expect(ids.find("c")).toBeUndefined();
  });
});

describe("LeadingIds", () => {
  it("prefixesOf of a text returns the ids of the leading texts that start it, shortest first", () => {
    const ids = new LeadingIds();
    const assigned = ["ab", "", "abc", "b", "a"].map((text) => ids.idOf(text));

    expect(assigned).toEqual([0, 1, 2, 3, 4]);
    expect(ids.prefixesOf("abd")).toEqual([1, 4, 0]);
    expect(ids.idOf("abc")).toBe(2);
  });
});

describe("KeyIndex", () => {
  // Segments: "", "a", "xy", "b", "a", "x${string}".
  const key: TemplateShape = { texts: ["/a/xy/b/a/x", ""], types: ["string"] };
  const index = indexOf(key, ["a", "b"], ["x", "xy"]);
  const literalFroms = [0, 1, 2, 4, 5];
  const leadingFroms = [0, 2, 3, 5, 6];

  it("literalAt of a key holds the id of each literal segment and none for a placeholder", () => {
    expect(index.literalAt).toEqual([undefined, 0, undefined, 1, 0, undefined]);
    expect(index.leadingsAt).toEqual([[], [], [0, 1], [], [], [0]]);
  });

  it("firstLiteral of an id returns its first position at or after the given one", () => {
    const firsts = literalFroms.map((from) => index.firstLiteral(0, from));

    expect(firsts).toEqual([1, 1, 4, 4, undefined]);
    expect(index.firstLiteral(2, 0)).toBeUndefined();
  });

  it("firstLeading of an id returns the first position at or after the given one", () => {
    const firsts = leadingFroms.map((from) => index.firstLeading(0, from));

    expect(firsts).toEqual([2, 2, 5, 5, undefined]);
    expect(index.firstLeading(1, 3)).toBeUndefined();
  });

  it("readCostFrom of a position counts each segment from it and each leading text it starts", () => {
    expect([0, 2, 3, 6].map((from) => index.readCostFrom(from))).toEqual([9, 7, 4, 0]);
  });
});
