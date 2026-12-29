import { describe, expect, it } from "vitest";
import {
  expressionStart,
  expressionWords,
  filledWords,
  type NameFacts,
  passedWords,
  wholeExpression,
} from "../../src/domain/just-value-words.js";

/** A justfile whose only variable is a path that just computes. */
const NAMES: NameFacts = { textOf: () => undefined, isRuledOut: (name) => name === "root" };

/** The words an expression passes where no caller sets the names it reads. */
const wordsOf = (text: string) => passedWords(expressionWords(text, wholeExpression(text), NAMES));

describe("expressionWords", () => {
  it.each([
    ['"-it"', ["-it"]],
    // A value just computes may be any word, and its strings show the flags it may give.
    ['env("F", "-it")', ["F", "-it", "$()"]],
    ["justfile_directory()", []],
    ['root / "api"', ["api"]],
    ["other", ["$()"]],
  ])("expressionWords of %s passes %j", (text, words) => {
    expect(wordsOf(text)).toEqual(words);
  });
});

describe("expressionStart", () => {
  it.each([
    ['"out/" + x', true],
    ['"-" + x', false],
    ["os()", true],
    ["env(x)", false],
    ["root + x", { name: "root" }],
    // An `if` gives the text of a branch, whatever the first name is.
    ['if root == "a" { "-it" } else { "" }', false],
  ])("expressionStart of %s is %j", (text, start) => {
    expect(expressionStart(text, wholeExpression(text))).toEqual(start);
  });
});

describe("filledWords", () => {
  const fill = (word: string) =>
    filledWords(word, (inner) => expressionWords(inner, wholeExpression(inner), NAMES));

  it("filledWords fills each interpolation of a word", () => {
    expect(fill('-{{"it"}}')).toEqual(["-it"]);
  });

  it("filledWords gives no unseen word where the start rules a flag out", () => {
    // A computed path stands as a path, which is no flag.
    expect(fill("{{root}}/a.yaml")).toEqual(["//a.yaml"]);
    expect(fill("out/{{other}}")).toEqual([]);
  });

  it("filledWords gives an unseen word where a computed value starts it", () => {
    expect(fill("{{other}}.yaml")).toEqual(["$().yaml"]);
  });
});
