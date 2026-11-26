import { describe, expect, it } from "vitest";
import { type HiddenRange, mergedRanges, rangesBefore } from "../../src/domain/hidden-ranges.js";
import { type ScannedList, ScannedText } from "../../src/domain/scanned-text.js";

/** The ranges as the counted list that `rangesBefore` reads. */
function listOf(ranges: readonly HiddenRange[]): ScannedList<HiddenRange> {
  return new ScannedText("").listOf(ranges);
}

describe("hidden ranges", () => {
  it("mergedRanges sorts the ranges and joins the ones that overlap", () => {
    const ranges = [
      { start: 8, end: 9 },
      { start: 1, end: 4 },
      { start: 3, end: 6 },
      { start: 2, end: 3 },
    ];

    expect(mergedRanges(ranges)).toEqual([
      { start: 1, end: 6 },
      { start: 8, end: 9 },
    ]);
  });

  it("mergedRanges keeps ranges that only touch apart", () => {
    const ranges = [
      { start: 1, end: 3 },
      { start: 3, end: 5 },
    ];

    expect(mergedRanges(ranges)).toEqual(ranges);
  });

  it("mergedRanges joins an empty range with a range it touches, also another empty one", () => {
    const ranges = [
      { start: 2, end: 2 },
      { start: 2, end: 2 },
      { start: 5, end: 7 },
      { start: 7, end: 7 },
      { start: 9, end: 9 },
      { start: 9, end: 11 },
    ];

    expect(mergedRanges(ranges)).toEqual([
      { start: 2, end: 2 },
      { start: 5, end: 7 },
      { start: 9, end: 11 },
    ]);
  });

  it("rangesBefore reads ranges of the made text as ranges of the text before", () => {
    // "abXYZWcd" with [2, 6) hidden shows "ab***cd".
    const ranges = [{ start: 2, end: 6 }];
    const shownRanges = [
      { start: 0, end: 1 },
      { start: 3, end: 4 },
      { start: 5, end: 7 },
    ];

    expect(rangesBefore(listOf(ranges), shownRanges)).toEqual([
      { start: 0, end: 1 },
      { start: 2, end: 6 },
      { start: 6, end: 8 },
    ]);
  });

  it("rangesBefore makes a range that touches a *** cover all it hides", () => {
    const ranges = [
      { start: 2, end: 6 },
      { start: 7, end: 9 },
    ];
    // "abXYZWcEFg" shows "ab***c***g": [4, 6) starts in the first *** and ends in the second.
    const shownRanges = [{ start: 4, end: 7 }];

    expect(rangesBefore(listOf(ranges), shownRanges)).toEqual([{ start: 2, end: 9 }]);
  });

  it("rangesBefore reads a range that ends where a *** starts as ending before it", () => {
    const ranges = [{ start: 2, end: 6 }];

    expect(rangesBefore(listOf(ranges), [{ start: 1, end: 2 }])).toEqual([{ start: 1, end: 2 }]);
  });
});
