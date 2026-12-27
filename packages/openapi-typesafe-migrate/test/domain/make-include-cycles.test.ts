import { describe, expect, it } from "vitest";
import { makeFile } from "../../src/domain/make-file-lines.js";
import { includeCycle } from "../../src/domain/make-include-cycles.js";
import { type IncludedFiles, withIncludedFiles } from "../../src/domain/make-includes.js";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { makeValues } from "../../src/domain/make-values.js";
import { folderEntriesOf } from "../../src/domain/make-wildcards.js";

const TEXTS: Readonly<Record<string, string>> = {
  "a.mk": "include b.mk\nA := 1\n",
  "b.mk": "override B := 2\ninclude a.mk\nC += 3\nD ?= 4\n",
  "c.mk": "E := 5\n",
};
const FILES: IncludedFiles = {
  includedText: (path) => TEXTS[path],
  folderEntries: folderEntriesOf(Object.keys(TEXTS)),
  isListed: () => true,
  missingPaths: new Set(),
};

const isComputed = (values: ReturnType<ReturnType<typeof makeValues>["final"]>): boolean =>
  values.some(({ segments }) => segments.some(({ kind }) => kind === "computed"));

describe("includeCycle", () => {
  it("includeCycle names the variables of the files from the repeated one on", () => {
    const open = new Set(["c.mk", "a.mk", "b.mk"]);

    const cycle = includeCycle(open, "a.mk", FILES.includedText, 7);

    expect(cycle).toEqual({ start: 7, names: new Set(["A", "B", "C", "D"]) });
  });
});

describe("withIncludedFiles and makeValues with an include cycle", () => {
  const text = "X := 0\ninclude a.mk\nB := plain\ngen:\n\t$(B)\n";
  const source = withIncludedFiles(text, "Makefile", FILES);

  it("withIncludedFiles records the cycle that a.mk and b.mk close", () => {
    expect(source.cycles.map(({ names }) => [...names].sort())).toEqual([["A", "B", "C", "D"]]);
  });

  it("makeValues keeps a variable of the cycle uncertain after a later assignment", () => {
    const values = makeValues(makeFile(readMakeLines(source.text), source.cycles));

    expect(isComputed(values.final("B"))).toBe(true);
  });

  it("makeValues leaves a variable outside the cycle certain", () => {
    const values = makeValues(makeFile(readMakeLines(source.text), source.cycles));

    expect(isComputed(values.final("X"))).toBe(false);
  });
});
