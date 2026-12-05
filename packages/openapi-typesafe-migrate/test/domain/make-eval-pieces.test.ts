import { describe, expect, it } from "vitest";
import { evalTextPieces } from "../../src/domain/make-eval-pieces.js";

const DOLLAR = "$";
const call = (name: string, body: string): string => `${DOLLAR}(${name} ${body})`;

/** The pieces of the whole of `text`, as text. */
const piecesOf = (text: string): string[] =>
  evalTextPieces(text, [{ start: 0, end: text.length }]).map(({ start, end }) =>
    text.slice(start, end),
  );

describe("evalTextPieces", () => {
  it("evalTextPieces reads the argument of each nested eval call as a piece of its own", () => {
    const text = `a ${call("eval", `b ${call("eval", "c")} d`)} e`;

    expect(piecesOf(text)).toEqual(["a ", "b ", "c", " d", " e"]);
  });

  it("evalTextPieces finds an eval call inside another function's argument", () => {
    const text = `x ${call("if", `y,${call("eval", "gen: ; run")}`)}`;

    expect(piecesOf(text)).toEqual([`x ${DOLLAR}(if y,`, "gen: ; run", ")"]);
  });

  it("evalTextPieces keeps a reference that is no eval call in its piece", () => {
    const text = `npx ${DOLLAR}(A)-typescript`;

    expect(piecesOf(text)).toEqual([text]);
  });
});
