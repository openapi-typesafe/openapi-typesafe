import { describe, expect, it } from "vitest";
import { type IncludedFiles, withIncludedFiles } from "../../src/domain/make-includes.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

const INCLUDED_TEXT = lines("A := 1", "B := 2");
const FILES: IncludedFiles = {
  includedText: (path) => (path === "mk/a.mk" ? INCLUDED_TEXT : undefined),
  listedPaths: ["mk/a.mk"],
  isListed: (path) => path === "mk/a.mk",
  missingPaths: new Set(),
};
const TEXT = lines("X := 0", "include mk/a.mk", "Y := 3", "include mk/a.mk", "Z := 4");

describe("withIncludedFiles and the offsets of each read", () => {
  const source = withIncludedFiles(TEXT, "Makefile", FILES);
  const reads = source.readsOf("mk/a.mk");
  const starts = [source.text.indexOf("A := 1"), source.text.lastIndexOf("A := 1")];

  it("withIncludedFiles gives one read per include line of the file", () => {
    expect(reads).toHaveLength(2);
  });

  it.each([0, 1])("withIncludedFiles places the first character of read %i at 0", (read) => {
    expect(reads[read]?.(starts[read] ?? -1)).toBe(0);
  });

  it.each([0, 1])("withIncludedFiles places the last character of read %i at its end", (read) => {
    const last = (starts[read] ?? 0) + INCLUDED_TEXT.length - 1;

    expect(reads[read]?.(last)).toBe(INCLUDED_TEXT.length - 1);
  });

  it("withIncludedFiles places no offset of the Makefile itself in a read", () => {
    expect(reads.map((read) => read(source.text.indexOf("Y := 3")))).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("withIncludedFiles places the Makefile's text after an include at its own offset", () => {
    const own = source.ownOffset(source.text.indexOf("Y := 3"));

    expect(own).toBe(TEXT.indexOf("Y := 3"));
  });
});
