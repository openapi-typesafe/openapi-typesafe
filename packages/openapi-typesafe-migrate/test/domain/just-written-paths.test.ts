import { describe, expect, it } from "vitest";
import { recipeHeaders } from "../../src/domain/just-recipe-parameters.js";
import { recipeWrittenPaths } from "../../src/domain/just-written-paths.js";

/** The paths that `key`, written by the last recipe of `text`, may be. */
function pathsOf(text: string, key: string): readonly string[] {
  return recipeWrittenPaths(text, recipeHeaders(text))(text.length)(key);
}

describe("recipeWrittenPaths", () => {
  it.each([
    ["a default", 'write f="a.sh":\n    x\n', "file:{{f}}", ["file:a.sh"]],
    [
      "the arguments of calls",
      'r: (write "a.sh") && (write "b.sh")\nwrite f:\n    x\n',
      "file:{{ f }}",
      ["file:a.sh", "file:b.sh"],
    ],
    ["two parameters", 'write d="x" f="a.sh":\n    x\n', "file:{{d}}/{{f}}", ["file:x/a.sh"]],
    ["a parameter of no known value", "write f:\n    x\n", "file:{{f}}", ["file:{{f}}"]],
    ["a default that is no string", "write f=`ls`:\n    x\n", "file:{{f}}", ["file:{{f}}"]],
    [
      "an argument that is no string",
      "r: (write v)\nwrite f:\n    x\n",
      "file:{{f}}",
      ["file:{{f}}"],
    ],
    [
      "an interpolation that is no parameter",
      'write f="a":\n    x\n',
      "file:{{f + 'x'}}",
      ["file:{{f + 'x'}}"],
    ],
    ["a path with no interpolation", "write:\n    x\n", "file:gen.sh", ["file:gen.sh"]],
    [
      "an argument with text after its string",
      'r: (write "a"x)\nwrite f:\n    x\n',
      "file:{{f}}",
      ["file:{{f}}"],
    ],
    ["a default of two strings", 'write f=("a" + "b"):\n    x\n', "file:{{f}}", ["file:{{f}}"]],
    ["a call with no name", "r: ()\nwrite f:\n    x\n", "file:{{f}}", ["file:{{f}}"]],
  ])("recipeWrittenPaths reads %s", (_, text, key, expected) => {
    expect(pathsOf(text, key)).toEqual(expected);
  });

  it("recipeWrittenPaths leaves a path of too many values unknown", () => {
    const calls = Array.from({ length: 9 }, (_, index) => `(write "a${index}" "b${index}")`);
    const text = `r: ${calls.join(" ")}\nwrite d f:\n    x\n`;

    expect(pathsOf(text, "file:{{d}}{{f}}{{d}}")).toEqual(["file:{{d}}{{f}}{{d}}"]);
  });

  it.each([
    ["a call on the last line", 'write f:\n    x\nr: (write "a.sh")', ["file:a.sh"]],
    ["a call that never closes", 'write f:\n    x\nr: (write "a.sh"\n', ["file:a.sh"]],
    ["a call of an unknown recipe", 'write f:\n    x\nr: (other "a.sh")\n', ["file:{{f}}"]],
    ["more arguments than parameters", 'write f:\n    x\nr: (write "a" "b")\n', ["file:a"]],
  ])("recipeWrittenPaths reads %s for the first recipe", (_, text, expected) => {
    expect(recipeWrittenPaths(text, recipeHeaders(text))(0)("file:{{f}}")).toEqual(expected);
  });

  it("recipeWrittenPaths reads the recipe whose header starts at the offset", () => {
    const text = 'write f="a.sh":\n    x\n';

    expect(recipeWrittenPaths(text, recipeHeaders(text))(0)("file:{{f}}")).toEqual(["file:a.sh"]);
  });

  it("recipeWrittenPaths gives the key itself before any recipe", () => {
    expect(recipeWrittenPaths("", [])(0)("file:{{f}}")).toEqual(["file:{{f}}"]);
  });
});
