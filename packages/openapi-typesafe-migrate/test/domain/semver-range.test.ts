import { describe, expect, it } from "vitest";
import { NO_LIMIT, overlaps, parseRange, type VersionLine } from "../../src/domain/semver-range.js";

/** The versions 0.17.0 and newer, below 1.0.0. */
const LINE: VersionLine = { from: [0, 17, 0], below: [1, 0, 0] };

const covers = (range: string, line = LINE): boolean => overlaps(parseRange(range) ?? [], line);

describe("overlaps", () => {
  it.each([
    "0.17.0",
    "0.17",
    "0",
    "0.x",
    "*",
    "^0.17.0",
    "^0.18.3",
    "^0",
    "^0.x",
    "~0.17.2",
    "~>0.17",
    "~0",
    ">=0.13",
    ">0.16",
    "<=0.17",
    "<0.17.1",
    "<1",
    "<2",
    ">=0.13 <0.18",
    "0.13.0 - 0.17.0",
    "^0.13 || ^0.17",
    ">= 0.17.0",
  ])("overlaps of %s with 0.17 and newer 0.x is true", (range) => {
    expect(covers(range)).toBe(true);
  });

  it.each([
    "0.16.9",
    "0.13",
    "0.13.x",
    "^0.13.0",
    "^0.0.3",
    "^0.0",
    "~0.16.1",
    "<0.17.0",
    "<=0.16",
    "1.0.0",
    "^1.0.0",
    ">=1",
    ">0",
    ">=0.13 <0.17",
    "0.13.0 - 0.16",
    "^0.13 || ^0.15",
  ])("overlaps of %s with 0.17 and newer 0.x is false", (range) => {
    expect(covers(range)).toBe(false);
  });

  it("overlaps with a line that has no end covers every newer version", () => {
    expect(covers(">=99", { from: [7, 0, 0], below: NO_LIMIT })).toBe(true);
  });
});

describe("parseRange", () => {
  it.each(["latest", "", "^7 || latest", "npm:^1", "^7.13.0abc", "-"])(
    "parseRange of %j is undefined",
    (text) => {
      expect(parseRange(text)).toBeUndefined();
    },
  );
});
