import { describe, expect, it } from "vitest";
import {
  readJustCommandLine,
  settingPiece,
} from "../../src/domain/call-graph/just-command-line.js";

/** The settings of a command line as text, and the words from its first recipe on. */
function read(words: readonly string[]) {
  const line = readJustCommandLine(words);
  return (
    line && {
      set: line.settings.map(
        ({ name, at, valueStart }) => `${name}=${words[at]?.slice(valueStart)}`,
      ),
      recipes: words.slice(line.recipeAt),
    }
  );
}

describe("readJustCommandLine", () => {
  it.each([
    [["just", "f=-it", "gen"], ["f=-it"], ["gen"]],
    [["just", "--set", "f", "-it", "gen"], ["f=-it"], ["gen"]],
    [["just", "--set=f", "-it", "gen"], ["f=-it"], ["gen"]],
    // A word after the first recipe is its argument, or the name of another one.
    [["just", "-f", "ci.just", "a=1", "gen", "c=3"], ["a=1"], ["gen", "c=3"]],
    [["/usr/bin/just", "gen"], [], ["gen"]],
    [["{{ just_executable() }}", "gen"], [], ["gen"]],
    [["just", "--set", "f"], [], []],
    [["just"], [], []],
  ])("readJustCommandLine reads %j", (words, set, recipes) => {
    expect(read(words)).toEqual({ set, recipes });
  });

  it("readJustCommandLine gives undefined for a command that runs no just", () => {
    expect(readJustCommandLine(["make", "f=-it"])).toBeUndefined();
  });
});

describe("settingPiece", () => {
  it("settingPiece rules a flag out by the start of the value, not of the word", () => {
    const piece = { kind: "written", isOneField: false } as const;

    const pieces = ["f=$X", "f=out/$X"].map((value) => settingPiece({ ...piece, value }, 2));

    expect(pieces).toEqual([
      { ...piece, value: "$X", hidden: { whole: "any", split: "any" } },
      { ...piece, value: "out/$X", hidden: { whole: "none", split: "none" } },
    ]);
  });
});
