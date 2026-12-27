import { describe, expect, it } from "vitest";
import {
  composeMaps,
  DerivedTextBuilder,
  identityMap,
  sourceEnd,
  sourceOffset,
  sourceRange,
  sourceSpan,
} from "../../src/domain/source/source-map.js";

// Round 9 of step 3: a decoded character maps to its whole escape, so a span that ends in one
// ends after the escape (`ab\x74` names all of `\x74`, not its `\`).
const SOURCE = 'x "ab\\x74c" y';
const ESCAPE_START = SOURCE.indexOf("\\");
const ESCAPE_WIDTH = 4;

/** The decoded text `abtc` of the quoted value: `t` is written as `\x74`. */
function decoded() {
  const builder = new DerivedTextBuilder(SOURCE, 3);
  builder.copy(3, ESCAPE_START);
  builder.write("t", ESCAPE_START, ESCAPE_WIDTH);
  builder.copy(ESCAPE_START + ESCAPE_WIDTH, ESCAPE_START + ESCAPE_WIDTH + 1);
  return builder.build();
}

describe("a source map with decoded characters", () => {
  it("sourceSpan of a span that ends in a decoded character ends after its escape", () => {
    const { map } = decoded();

    expect(sourceSpan(map, { start: 0, end: 3 })).toEqual({ start: 3, end: ESCAPE_START + 4 });
  });

  it("sourceSpan reads a decoded character and the copy after it as one piece", () => {
    const { map } = decoded();

    expect(sourceSpan(map, { start: 1, end: 4 })).toEqual({
      start: 4,
      end: SOURCE.indexOf('"', 4),
    });
  });

  it("sourceOffset maps the end of a text that ends in a decoded character after it", () => {
    const builder = new DerivedTextBuilder(SOURCE, 3);
    builder.write("t", ESCAPE_START, ESCAPE_WIDTH);

    expect(sourceOffset(builder.build().map, 1)).toBe(ESCAPE_START + ESCAPE_WIDTH);
  });

  it("sourceEnd gives where the piece of the last character ends, and the start for none", () => {
    const { map } = decoded();

    expect([sourceEnd(map, 0), sourceEnd(map, 2), sourceEnd(map, 3)]).toEqual([
      3,
      ESCAPE_START,
      ESCAPE_START + ESCAPE_WIDTH,
    ]);
  });

  it("sourceRange of a span in two pieces runs to the end of its last escape", () => {
    const builder = new DerivedTextBuilder(SOURCE, 0);
    builder.copy(0, 1);
    builder.write("t", ESCAPE_START, ESCAPE_WIDTH);

    const range = sourceRange(builder.build().map, { start: 0, end: 2 });

    expect(range).toEqual({ start: 0, end: ESCAPE_START + ESCAPE_WIDTH });
  });

  it("composeMaps keeps the whole escape of an outer decoded character that a copy reads", () => {
    const outer = decoded().map;
    const inner = identityMap({ start: 1, end: 3 });

    const composed = composeMaps(outer, inner);

    expect(sourceSpan(composed, { start: 0, end: 2 })).toEqual({
      start: 4,
      end: ESCAPE_START + ESCAPE_WIDTH,
    });
  });

  it("composeMaps places an inner decoded character over all the outer text it reads", () => {
    const outer = identityMap({ start: 0, end: SOURCE.length });
    const builder = new DerivedTextBuilder(SOURCE, 0);
    builder.write("t", ESCAPE_START, ESCAPE_WIDTH);

    const composed = composeMaps(outer, builder.build().map);

    expect(composed.runs).toEqual([
      { derived: 0, source: ESCAPE_START, length: 1, sourceLength: ESCAPE_WIDTH },
    ]);
  });
});
