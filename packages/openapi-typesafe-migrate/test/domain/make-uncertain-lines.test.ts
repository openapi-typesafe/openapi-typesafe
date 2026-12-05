import { describe, expect, it } from "vitest";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { uncertainWords } from "../../src/domain/make-uncertain-lines.js";

const uncertainOf = (text: string): string[] =>
  readMakeLines(text).uncertain.map(({ start, end }) => text.slice(start, end));

describe("readMakeLines and lines make stops on or decides by expansion", () => {
  it.each([
    ["no separator", "gen:\n\techo a\nnpx x\n", ["npx x"]],
    ["spaces for a tab", "gen:\n    npx x\n", ["    npx x"]],
    ["a recipe line before a rule", "\tnpx x\ngen:\n", ["\tnpx x"]],
    ["a recipe line with a colon before a rule", "\ta: b\n", ["\ta: b"]],
    ["a recipe line after a computed head", "$(call head,gen)\n\tnpx x\n", ["\tnpx x"]],
  ])("readMakeLines takes a line with %s as uncertain", (_, text, uncertain) => {
    expect(uncertainOf(text)).toEqual(uncertain);
  });

  it.each([
    ["a reference", "$(info x)\n"],
    ["vpath", "gen:\n\techo a\nvpath %.c a:b\n"],
    ["load", "load x.so\n"],
    ["an assignment after a computed head", "$(info x)\n\tY = 2\n"],
  ])("readMakeLines reads a line with %s for certain", (_, text) => {
    expect(uncertainOf(text)).toEqual([]);
  });

  it("readMakeLines reads no rule from vpath", () => {
    expect(readMakeLines("vpath %.c a:b\n").rules).toEqual([]);
  });
});

describe("uncertainWords", () => {
  it("uncertainWords gives each old package name once, where the text writes it", () => {
    const text = "x openapi-typescript y\n";
    const range = { start: 0, end: text.length - 1 };

    const words = uncertainWords(text, [range, range]);

    expect(words).toEqual([{ written: "openapi-typescript", start: 2 }]);
  });
});
