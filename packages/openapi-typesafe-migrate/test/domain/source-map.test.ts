import { describe, expect, it } from "vitest";
import { MigrationBugError } from "../../src/domain/migration-bug.js";
import {
  composeMaps,
  DerivedTextBuilder,
  identityMap,
  sourceOffset,
  sourceSpan,
} from "../../src/domain/source/source-map.js";
import { isWithin, spanLength, spanOf, spanText } from "../../src/domain/source/span.js";

describe("spanOf", () => {
  it("makes a span and its length and text", () => {
    const span = spanOf(2, 5);

    expect([spanLength(span), spanText("abcdefg", span)]).toEqual([3, "cde"]);
  });

  it.each([
    [3, 2],
    [-1, 2],
    [0.5, 2],
    [0, Number.NaN],
  ])("throws on the reversed, negative or broken range [%d, %d)", (start, end) => {
    expect(() => spanOf(start, end)).toThrow(MigrationBugError);
  });

  it.each([
    [{ start: 2, end: 4 }, true],
    [{ start: 1, end: 4 }, false],
    [{ start: 2, end: 6 }, false],
    [{ start: 5, end: 5 }, true],
  ])("tells whether %j is within [2, 5)", (inner, isInside) => {
    expect(isWithin(inner, { start: 2, end: 5 })).toBe(isInside);
  });
});

/** `npx "open"api` without its quotes: `npx open` from 0 and `api` from 10. */
function unquoted() {
  const builder = new DerivedTextBuilder('npx "open"api');
  builder.copy(0, 4);
  builder.copy(5, 9);
  builder.copy(9, 9);
  builder.copy(10, 13);
  return builder.build();
}

describe("DerivedTextBuilder", () => {
  it("builds the text and merges pieces that are contiguous in the Source", () => {
    const builder = new DerivedTextBuilder("abcdef");
    builder.copy(0, 2);
    builder.copy(2, 3);
    builder.copy(4, 6);

    const derived = builder.build();

    expect(derived).toEqual({
      text: "abcef",
      map: {
        runs: [
          { derived: 0, source: 0, length: 3 },
          { derived: 3, source: 4, length: 2 },
        ],
        length: 5,
      },
    });
  });
});

describe("sourceOffset and sourceSpan", () => {
  it("maps each offset of a derived text, and its end, to the Source", () => {
    const { map } = unquoted();

    expect([0, 3, 4, 7, 8, 10, 11].map((offset) => sourceOffset(map, offset))).toEqual([
      0, 3, 5, 8, 10, 12, 13,
    ]);
  });

  it("maps a span within one piece, and an empty span, to the Source", () => {
    const { map } = unquoted();

    expect([sourceSpan(map, { start: 4, end: 8 }), sourceSpan(map, { start: 8, end: 8 })]).toEqual([
      { start: 5, end: 9 },
      { start: 10, end: 10 },
    ]);
  });

  it("gives no Source span for a span across a cut", () => {
    expect(sourceSpan(unquoted().map, { start: 4, end: 11 })).toBeUndefined();
  });

  it("maps a span across runs that are contiguous in the Source", () => {
    const map = {
      runs: [
        { derived: 0, source: 3, length: 2 },
        { derived: 2, source: 5, length: 2 },
      ],
      length: 4,
    };

    expect(sourceSpan(map, { start: 1, end: 4 })).toEqual({ start: 4, end: 7 });
  });

  it.each([-1, 12])("throws on the offset %d outside the derived text", (offset) => {
    expect(() => sourceOffset(unquoted().map, offset)).toThrow(MigrationBugError);
  });

  it("throws on any offset of a map with no runs", () => {
    const empty = new DerivedTextBuilder("abc").build();

    expect(() => sourceOffset(empty.map, 0)).toThrow(MigrationBugError);
  });

  it("maps the place of an empty identity text", () => {
    expect(sourceSpan(identityMap({ start: 4, end: 4 }), { start: 0, end: 0 })).toEqual({
      start: 4,
      end: 4,
    });
  });
});

describe("composeMaps", () => {
  it("maps a text derived from a derived text to the Source through both", () => {
    const outer = unquoted();
    const inner = new DerivedTextBuilder(outer.text);
    inner.copy(4, 11);

    const composed = composeMaps(outer.map, inner.build().map);

    expect(composed).toEqual({
      runs: [
        { derived: 0, source: 5, length: 4 },
        { derived: 4, source: 10, length: 3 },
      ],
      length: 7,
    });
  });

  it("keeps the identity of a slice of the Source", () => {
    const composed = composeMaps(
      identityMap({ start: 10, end: 20 }),
      identityMap({ start: 2, end: 5 }),
    );

    expect([sourceOffset(composed, 0), sourceOffset(composed, 3)]).toEqual([12, 15]);
  });
});
