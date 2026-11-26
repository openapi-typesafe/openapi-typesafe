import { describe, expect, it } from "vitest";
import {
  CharacterClass,
  redactedText,
  ScannedList,
  ScannedText,
} from "../../src/domain/scanned-text.js";

const NO_PART = { start: 0, end: 0 };

/** Whether a part of a text, read as plain text, is `expected`. */
function isText(expected: string): (part: string) => boolean {
  return (part) => part === expected;
}

describe("ScannedText", () => {
  it("find gives where the match starts and ends, and reads to its end and one more", () => {
    const text = new ScannedText("ab@cd@@");

    const match = text.find(/@+/g, 3);

    expect([match, text.readCount]).toEqual([{ index: 5, end: 7 }, 7 - 3 + 1]);
  });

  it("find with no match reads to the end of the text for a global pattern", () => {
    const text = new ScannedText("abcdef");

    const match = text.find(/@/g, 2);

    expect([match, text.readCount]).toEqual([null, 6 - 2 + 1]);
  });

  it("isAt reads one character, and nothing outside the text", () => {
    const text = new ScannedText("a1");

    const found = [text.isAt(/[a-z]/y, 0), text.isAt(/[a-z]/y, 1), text.isAt(/[a-z]/y, -1)];

    expect([found, text.readCount]).toEqual([[true, false, false], 2 + 1]);
  });

  it("find with a pattern that has neither g nor y fails, as it would read from the start", () => {
    expect(() => new ScannedText("abc").find(/b/, 1)).toThrow(TypeError);
  });

  it("isAt with a pattern that is not sticky fails, as it would look past its index", () => {
    expect(() => new ScannedText("abc").isAt(/b/g, 0)).toThrow(TypeError);
  });

  it("find with a sticky pattern and no match reads only where it starts", () => {
    const text = new ScannedText("abcdef");

    const match = text.find(/x/y, 2);

    expect([match, text.readCount]).toEqual([null, 1]);
  });

  it("find from past the end of the text finds nothing and reads nothing", () => {
    const text = new ScannedText("abc");

    expect([text.find(/a/g, 5), text.readCount]).toEqual([null, 0]);
  });

  it("indexOfAny reads to the character it finds, or to the end of the text", () => {
    const text = new ScannedText("ab cd");
    const spaces = new CharacterClass(/[\s"]/g);

    const found = [
      text.indexOfAny(spaces, 1),
      text.indexOfAny(spaces, 3),
      text.indexOfAny(spaces, 6),
    ];

    expect([found, text.readCount]).toEqual([[2, -1, -1], 3 - 1 + 1 + (5 - 3 + 1)]);
  });

  it("isAnyAt reads one character, ASCII or not, and nothing outside the text", () => {
    const text = new ScannedText("aé1");
    const letters = new CharacterClass(/[a-zé]/g);

    const found = [0, 1, 2, -1, 3].map((index) => text.isAnyAt(letters, index));

    expect([found, text.readCount]).toEqual([[true, true, false, false, false], 3 * 2]);
  });

  it.each([/[ab]/, /ab/g, /[a]+/g, /[a]|b/g, /./gu])(
    "CharacterClass of %s fails, as it may match more or less than one character",
    (pattern) => {
      expect(() => new CharacterClass(pattern)).toThrow(TypeError);
    },
  );

  // A class of one literal is found by indexOf; the others, and any with the i flag, by the pattern.
  it.each([
    [/@/g, "a@b@", 2, 3],
    [/\?/g, "a?b?", 2, 3],
    [/#/g, "a#b", 0, 1],
    [/a/gi, "xAa", 0, 1],
    [/\./g, "x.y", 0, 1],
    [/\s/g, "a b", 0, 1],
    [/@/g, "abc", 0, -1],
  ])("CharacterClass of %s finds it in %j from %i at %i", (pattern, text, from, expected) => {
    expect(new CharacterClass(pattern).firstIn(text, from)).toBe(expected);
  });

  it.each([/[\]a]/g, /\?/g, /@/g, /[^/\\]/g])("CharacterClass of %s is made", (pattern) => {
    expect(new CharacterClass(pattern).firstIn("x]?@a", 0)).toBeGreaterThanOrEqual(0);
  });

  it("startsWith and lastIndexIn count the characters they read", () => {
    const text = new ScannedText("a@b@c@d");

    const read = [text.startsWith("@b", 1), text.lastIndexIn("@", 1, 5)];

    expect([read, text.readCount]).toEqual([[true, 3], 3 + 5]);
  });

  it("lastIndexIn finds only a literal that starts and ends inside its part", () => {
    const text = new ScannedText("@a@@");

    const found = [text.lastIndexIn("@", 1, 2), text.lastIndexIn("@@", 1, 3)];

    expect(found).toEqual([-1, -1]);
  });

  it("holds gives the rule its parts as plain text and counts their lengths", () => {
    const text = new ScannedText("http://h/x");
    const rule = (scheme: string, host: string) => scheme === "http:" && host === "h";

    const held = text.holds(rule, { start: 0, end: 5 }, { start: 7, end: 8 });

    expect([held, text.readCount]).toEqual([true, 5 + 1 + 1]);
  });

  it("withHidden hides each range and counts its reads with the text it was made from", () => {
    const text = new ScannedText("abcdefg");
    const made = text.withHidden([
      { start: 1, end: 3 },
      { start: 5, end: 5 },
    ]);

    const held = made.holds(isText("a***de***fg"), { start: 0, end: made.length }, NO_PART);

    expect([held, text.readCount]).toEqual([true, 7 + 1 + (11 + 1)]);
  });

  it("listOf gives a list whose reads count one each with the text", () => {
    const text = new ScannedText("abc");
    const list = text.listOf(["x"]);
    list.add("y");

    const read = [list.at(1), list.at(2), list.length];

    expect([read, text.readCount]).toEqual([["y", undefined, 2], 2]);
  });

  it("redactedText shows the ranges found in the message as ***", () => {
    const shown = redactedText("abcdefg", () => [{ start: 1, end: 3 }]);

    expect(shown).toBe("a***defg");
  });

  it("ScannedText offers only counted reads, so its text can not be read around the count", () => {
    const members = Object.getOwnPropertyNames(ScannedText.prototype).sort();
    const text = new ScannedText("SECRET");

    expect(members).toEqual(
      [
        "constructor",
        "find",
        "holds",
        "indexOfAny",
        "isAnyAt",
        "isAt",
        "lastIndexIn",
        "length",
        "listOf",
      ]
        .concat(["readCount", "startsWith", "withHidden"])
        .sort(),
    );
    expect(`${String(text)}${JSON.stringify(text)}`).not.toContain("SECRET");
  });

  it("ScannedList offers only counted reads of its items", () => {
    const members = Object.getOwnPropertyNames(ScannedList.prototype).sort();

    expect(members).toEqual(["add", "at", "constructor", "length"]);
  });
});
