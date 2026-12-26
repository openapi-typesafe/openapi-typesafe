import { describe, expect, it } from "vitest";
import { lastSegment, segmentIndex } from "../../src/application/segment-index.js";

/**
 * The files that name a path segment whole: by the index of whole names for a plain segment,
 * by a scan of the texts for a segment with other characters (`gen tool.sh`), and every unread
 * file where the plan could not read one, since it may name any segment.
 */

const texts = (entries: Readonly<Record<string, string>>): ReadonlyMap<string, string> =>
  new Map(Object.entries(entries));

describe("segmentIndex", () => {
  it("namingFiles gives the files that name a plain segment as a whole name", () => {
    const files = { "ci.sh": "bash gen.sh -it\n", "b.sh": "bash lib.gen.sh\n", "c.sh": "gen.sh" };

    const index = segmentIndex(Object.keys(files), texts(files));

    expect(index.namingFiles("gen.sh")).toEqual(["ci.sh", "c.sh"]);
    expect(index.namingFiles("other.sh")).toEqual([]);
  });

  it("namingFiles scans for a segment with a blank, at the start and at the end of a text", () => {
    const files = {
      "a.sh": "gen tool.sh -it",
      "b.sh": 'bash "./gen tool.sh"',
      "c.sh": "bash my-gen tool.sh",
      "d.sh": "bash gen tool.sh2 && bash gen tool.shx",
    };

    const index = segmentIndex(Object.keys(files), texts(files));

    expect(index.namingFiles("gen tool.sh")).toEqual(["a.sh", "b.sh"]);
  });

  it("namingFiles finds a later whole use after a use inside a longer name", () => {
    const files = { "a.sh": "bash xgen tool.sh; bash gen tool.sh" };

    const index = segmentIndex(Object.keys(files), texts(files));

    expect(index.namingFiles("gen tool.sh")).toEqual(["a.sh"]);
  });

  it("namingFiles gives every unread file where the plan could not read one", () => {
    const files = { "a.sh": "bash gen.sh" };

    const index = segmentIndex(["a.sh", "big.sh", "other.sh"], texts(files));

    expect(index.namingFiles("gen.sh")).toEqual(["big.sh", "other.sh"]);
    expect(index.namingFiles("gen tool.sh")).toEqual(["big.sh", "other.sh"]);
  });

  it.each([
    ["scripts/gen.sh", "gen.sh"],
    ["gen.sh", "gen.sh"],
    ["a/b/", ""],
  ])("lastSegment of %s is %s", (path, segment) => {
    expect(lastSegment(path)).toBe(segment);
  });
});
