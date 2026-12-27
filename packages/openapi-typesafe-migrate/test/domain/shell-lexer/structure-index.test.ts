import { describe, expect, it } from "vitest";
import { OPENER, StructureIndex } from "../../../src/domain/shell-lexer/structure-index.js";

describe("StructureIndex", () => {
  it("StructureIndex reads no piece outside the scanned span", () => {
    const index = new StructureIndex("a b", 0, 3);

    expect(index.kindAt(10)).toBe(OPENER.NONE);
    expect(index.endAt(10)).toBe(10);
  });

  it("holeStartsIn gives the holes inside a span in order, recorded in any order", () => {
    const index = new StructureIndex("{{a}} {{b}} {{c}}", 0, 17);
    for (const start of [12, 0, 6]) {
      index.record(start, OPENER.HOLE);
    }

    expect(index.holeStartsIn(0, 17)).toEqual([0, 6, 12]);
    expect(index.holeStartsIn(1, 12)).toEqual([6]);
  });
});
