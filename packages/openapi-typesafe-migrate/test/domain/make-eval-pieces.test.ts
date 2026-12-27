import { describe, expect, it } from "vitest";
import { evalTextPieces } from "../../src/domain/make-eval-pieces.js";

const DOLLAR = "$";
const HOLE = "_";
const call = (name: string, body: string): string => `${DOLLAR}(${name} ${body})`;

/** The levels of the whole of `text`, as text, each hole written as HOLE. */
const piecesOf = (text: string): string[] =>
  evalTextPieces(text, [{ start: 0, end: text.length }]).map(({ start, end, holes }) => {
    let written = "";
    let at = start;
    for (const hole of holes) {
      written += `${text.slice(at, hole.start)}${HOLE}`;
      at = hole.end;
    }
    return `${written}${text.slice(at, end)}`;
  });

describe("evalTextPieces", () => {
  it("evalTextPieces reads the argument of each nested eval call as a level of its own", () => {
    const text = `a ${call("eval", `b ${call("eval", "c")} d`)} e`;

    expect(piecesOf(text)).toEqual(["a _ e", "b _ d", "c"]);
  });

  it("evalTextPieces keeps the words around an eval call one word with a hole", () => {
    const text = `npx openapi-${call("eval", "X=1")}typescript`;

    expect(piecesOf(text)).toEqual(["npx openapi-_typescript", "X=1"]);
  });

  it("evalTextPieces finds an eval call inside another function's argument", () => {
    const text = `x ${call("if", `y,${call("eval", "gen: ; run")}`)}`;

    expect(piecesOf(text)).toEqual([`x ${DOLLAR}(if y,_)`, "gen: ; run"]);
  });

  it("evalTextPieces keeps a reference that is no eval call in its level", () => {
    const text = `npx ${DOLLAR}(A)-typescript`;

    expect(piecesOf(text)).toEqual([text]);
  });
});
