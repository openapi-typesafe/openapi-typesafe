import { describe, expect, it } from "vitest";
import {
  encodedWord,
  escapeWidth,
  execFormCharacters,
  execFormScript,
  execFormText,
  joinedCharacters,
  splitWordsCharacters,
} from "../../src/domain/exec-form-scripts.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import type { ShellWord } from "../../src/domain/shell-word-parts.js";

/** The values of the words of the first command a shell reads in `text`. */
const wordsOf = (text: string): string[] =>
  findInvocations(text).invocations[0]?.words.map((word) => word.value) ?? [];

/** A word placed where `source` writes `raw` from `start` on. */
const placedWord = (source: string, raw: string, value = raw): ShellWord => {
  const start = source.indexOf(raw);
  return { start, end: start + raw.length, value, raw };
};

describe("execFormText", () => {
  it.each([
    [["npx", "openapi-typescript", "a b.yaml"]],
    [["sh", "-c", "echo $HOME && ls"]],
    [["echo", "it's", '"quoted"', "back\\slash"]],
    [["if", "then", "!"]],
    [["printf", "a\nb"]],
    [["x", "", "y"]],
    [["a;b", "c|d", "e&f", "(g)", "<h>"]],
  ])("execFormText writes words that a shell reads as they are: %j", (values) => {
    expect(wordsOf(execFormText(values))).toEqual(values);
  });
});

describe("escapeWidth", () => {
  it.each([
    ["\\u0061", 6],
    ["\\x61", 4],
    ["\\U00000061", 10],
    ['\\"', 2],
    ["''", 2],
    ["a", 1],
  ])("escapeWidth of %s is %d", (raw, width) => {
    expect(escapeWidth(raw, 0)).toBe(width);
  });
});

describe("execFormScript", () => {
  it("execFormScript places each word where the file writes it, through its escapes", () => {
    const source = '["npx", "openapi-typescript", "\\u0061.yaml"]';
    const words = [
      placedWord(source, "npx"),
      placedWord(source, "openapi-typescript"),
      placedWord(source, "\\u0061.yaml", "a.yaml"),
    ];

    const script = execFormScript(source, words);

    expect(wordsOf(script.text)).toEqual(["npx", "openapi-typescript", "a.yaml"]);
    expect(script.mode).toBe("whole");
  });

  it("execFormScript copies a shell word as written, or its raw text where it is not placed", () => {
    const source = "command: npx 'a b'";
    const placed = placedWord(source, "'a b'", "a b");
    const unplaced: ShellWord = { start: 0, end: 0, value: "x y", raw: '"x y"' };

    const characters = execFormCharacters(source, [placed, unplaced], () => true);

    expect(characters.text).toBe(`'a b' "x y"`);
    expect(characters.offsets.slice(-5)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("encodedWord and joinedCharacters", () => {
  it("encodedWord writes an empty value as two quotes at its place", () => {
    expect(encodedWord({ text: "", offsets: [], ends: [] }, 7)).toEqual({
      text: "''",
      offsets: [7, 7],
      ends: [8, 8],
    });
  });

  it("joinedCharacters places the blank before a part where that part starts", () => {
    const joined = joinedCharacters([
      { text: "a", offsets: [0], ends: [1] },
      { text: "b", offsets: [5], ends: [6] },
    ]);

    expect(joined).toEqual({ text: "a b", offsets: [0, 5, 5], ends: [1, 6, 6] });
  });
});

describe("splitWordsCharacters", () => {
  const split = (text: string): string[] =>
    wordsOf(
      splitWordsCharacters({
        text,
        offsets: Array.from(text, (_, index) => index),
        ends: Array.from(text, (_, index) => index + 1),
      }).text,
    );

  it.each([
    ["openapi-typescript a.yaml ; -it", ["openapi-typescript", "a.yaml", ";", "-it"]],
    ["a $HOME `x` *.ts", ["a", "$HOME", "`x`", "*.ts"]],
    ["a 'b $c' \"d $e\"", ["a", "b $c", "d $e"]],
    ['a b\\ c "d\\"e"', ["a", "b c", 'd"e']],
    // A `\` in single quotes is a character: the next quote closes them.
    ["'a\\' ;b", ["a\\", ";b"]],
  ])("splitWordsCharacters splits %s as a shell does, with no operators", (text, words) => {
    expect(split(text)).toEqual(words);
  });
});
