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
  const builder = new DerivedTextBuilder('npx "open"api', 0);
  builder.copy(0, 4);
  builder.copy(5, 9);
  builder.copy(9, 9);
  builder.copy(10, 13);
  return builder.build();
}

describe("DerivedTextBuilder", () => {
  it("builds the text and merges pieces that are contiguous in the Source", () => {
    const builder = new DerivedTextBuilder("abcdef", 0);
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

  it("finds the run of an offset by halving, reading few runs of a long map", () => {
    const runCount = 1024;
    const runs = Array.from({ length: runCount }, (_, index) => ({
      derived: index,
      source: 2 * index,
      length: 1,
    }));
    let reads = 0;
    const counted = new Proxy(runs, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) {
          reads++;
        }
        return Reflect.get(target, key, receiver);
      },
    });

    const offset = sourceOffset({ runs: counted, length: runCount }, 1000);

    expect(offset).toBe(2000);
    // Halving reads about log2(1024) = 10 runs; a scan from the start would read 1000.
    expect(reads).toBeLessThanOrEqual(12);
  });

  it.each([-1, 12])("throws on the offset %d outside the derived text", (offset) => {
    expect(() => sourceOffset(unquoted().map, offset)).toThrow(MigrationBugError);
  });

  it("throws on any offset of a map with no runs", () => {
    const empty = { runs: [], length: 0 };

    expect(() => sourceOffset(empty, 0)).toThrow(MigrationBugError);
  });

  it("maps the place of an empty built text to where it was made", () => {
    const empty = new DerivedTextBuilder("abc", 2).build();

    expect(sourceSpan(empty.map, { start: 0, end: 0 })).toEqual({ start: 2, end: 2 });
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
    const inner = new DerivedTextBuilder(outer.text, 0);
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
