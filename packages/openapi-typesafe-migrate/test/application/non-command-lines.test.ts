import { describe, expect, it } from "vitest";
import { blockCommentLines } from "../../src/application/comment-blocks.js";
import { nonCommandLines } from "../../src/application/non-run-files.js";

/**
 * The lines of a text that are no command places: comment lines, Python docstrings and
 * PowerShell block comments, and the lines of a spelling word list up to the line that closes
 * its bracket. A triple-quoted string that an expression takes stays a text the accounting
 * reads.
 */

const indexes = (found: ReadonlySet<number>): number[] => [...found].sort((a, b) => a - b);
const linesOf = (text: string): string[] => text.split("\n");

describe("blockCommentLines", () => {
  it("blockCommentLines finds a module docstring after comments and a one-line body docstring", () => {
    const text = [
      "# gen.py",
      "",
      '"""Runs openapi-typescript',
      'on the schema."""',
      "def gen():  # the generator",
      '    """Runs openapi-typescript a.yaml."""',
      '    run("npx openapi-typescript a.yaml")',
    ].join("\n");

    expect(indexes(blockCommentLines("gen.py", linesOf(text)))).toEqual([2, 3, 5]);
  });

  it("blockCommentLines keeps a triple-quoted string an expression takes", () => {
    const text =
      'run(\n    """npx openapi-typescript a.yaml"""\n)\ncmd = """npx openapi-typescript"""';

    expect(indexes(blockCommentLines("gen.py", linesOf(text)))).toEqual([]);
  });

  it("blockCommentLines finds a PowerShell block comment up to its close", () => {
    const text = "<# Runs\nopenapi-typescript\n#>\nnpx openapi-typescript a.yaml\n<# one line #>";

    expect(indexes(blockCommentLines("gen.ps1", linesOf(text)))).toEqual([0, 1, 2, 4]);
  });

  it("blockCommentLines finds no block in a language without them", () => {
    expect(indexes(blockCommentLines("gen.sh", ['"""', "x", '"""']))).toEqual([]);
  });
});

describe("nonCommandLines", () => {
  it("nonCommandLines skips a word list up to the line that closes its bracket", () => {
    const text = [
      "{",
      '  "cSpell.words": [',
      '    "openapi-typescript",',
      '    "redocly"',
      "  ],",
      '  "gen": "npx openapi-typescript a.yaml"',
      "}",
    ].join("\n");

    expect(indexes(nonCommandLines("settings.json", linesOf(text)))).toEqual([1, 2, 3, 4]);
  });

  it("nonCommandLines skips a word list on one line and the comment lines", () => {
    const text = [
      'words = ["openapi-typescript"]',
      "# npx openapi-typescript a.yaml",
      "// npx openapi-typescript a.yaml",
      "#!/bin/sh",
      "npx openapi-typescript a.yaml",
    ].join("\n");

    expect(indexes(nonCommandLines("a.toml", linesOf(text)))).toEqual([0, 1, 2]);
  });
});
