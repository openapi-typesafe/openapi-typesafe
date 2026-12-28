import { describe, expect, it } from "vitest";
import {
  arithmeticWrites,
  isExpandedWord,
  wordWrites,
} from "../../src/domain/shell-policy/word-writes.js";

/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");

describe("wordWrites", () => {
  it("wordWrites of default assignments with and without a colon gives their names", () => {
    expect(wordWrites(`${braced("v:=x")}${braced("w=y")}`)).toEqual(["v", "w"]);
  });

  it("wordWrites of an element's default assignment gives its array", () => {
    expect(wordWrites(`"${braced("a[1]:=-it")}"`)).toEqual(["a"]);
  });

  it("wordWrites of a default value with no assignment gives no name", () => {
    expect(wordWrites(`${braced("v:-x")}${braced("#v")}`)).toEqual([]);
  });

  it("wordWrites skips single-quoted parts but reads double-quoted ones", () => {
    expect([wordWrites(`'${braced("v:=x")}'`), wordWrites(`"'${braced("v:=x")}'"`)]).toEqual([
      [],
      ["v"],
    ]);
  });

  it("wordWrites keeps an escaped quote as a character", () => {
    expect(wordWrites(`\\'${braced("v:=x")}`)).toEqual(["v"]);
  });

  it("wordWrites of arithmetic gives the names it assigns", () => {
    expect(wordWrites("$(( n = 1, m += 2 ))")).toEqual(["n", "m"]);
  });

  it("wordWrites of an assignment in a subscript gives its name", () => {
    expect(wordWrites(braced("a[i=2]"))).toEqual(["i"]);
  });

  it("wordWrites of an unclosed arithmetic text reads it to the end", () => {
    expect(wordWrites("$(( n = 1")).toEqual(["n"]);
  });

  it("wordWrites of an assignment to a computed name is undefined", () => {
    expect(wordWrites("$(( $n = 1 ))")).toBeUndefined();
  });

  it("wordWrites of a word with no write gives no name", () => {
    expect(wordWrites("--enum")).toEqual([]);
  });
});

describe("arithmeticWrites", () => {
  it("arithmeticWrites of steps before and after a name gives the name", () => {
    expect(arithmeticWrites("++i, j--")).toEqual(["i", "j"]);
  });

  it("arithmeticWrites of a compound assignment gives its name, a comparison none", () => {
    expect([arithmeticWrites("n <<= 1"), arithmeticWrites("n == 1")]).toEqual([["n"], []]);
  });

  it("arithmeticWrites of an element's assignment gives its array", () => {
    expect(arithmeticWrites("a[1] = 2")).toEqual(["a"]);
  });

  it("arithmeticWrites of a step of a computed name is undefined", () => {
    expect([arithmeticWrites("++$n"), arithmeticWrites(`${braced("n")}++`)]).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("isExpandedWord", () => {
  it("isExpandedWord of an expansion or a substitution outside single quotes is true", () => {
    expect([isExpandedWord('"$cmd"'), isExpandedWord("`date`")]).toEqual([true, true]);
  });

  it("isExpandedWord of an expansion in single quotes is false", () => {
    expect(isExpandedWord("'v=$x'")).toBe(false);
  });
});
