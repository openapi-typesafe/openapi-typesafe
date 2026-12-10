import { describe, expect, it } from "vitest";
import { LayeredFunctions } from "../../../src/domain/shell-policy/function-tables.js";
import type {
  FunctionNames,
  FunctionTable,
} from "../../../src/domain/shell-policy/sourced-functions.js";

const DEEP_CHAIN = 100_000;
const SETS_OUT: FunctionNames = new Map([
  ["OUT", { name: "OUT", values: ["a.ts"], isWhole: true }],
]);

/** A chain of sourced files that each source the next, as the shell effects build it. */
function sourcedChain(length: number, last: FunctionTable): LayeredFunctions {
  let table = new LayeredFunctions(new Map(), [last]);
  for (let index = 1; index < length; index += 1) {
    table = new LayeredFunctions(new Map(), [new LayeredFunctions(new Map(), [table])]);
  }
  return table;
}

describe("LayeredFunctions", () => {
  it("get through a chain of 100000 sourced files finds the deepest function", () => {
    const table = sourcedChain(DEEP_CHAIN, new Map([["gen", SETS_OUT]]));

    expect(table.get("gen")).toBe(SETS_OUT);
  });

  it("has through a chain of 100000 sourced files is false for a name none defines", () => {
    const table = sourcedChain(DEEP_CHAIN, new Map());

    expect(table.has("gen")).toBe(false);
  });

  it("get of a name two sourced files define differently is any name", () => {
    const other: FunctionNames = new Map();
    const table = new LayeredFunctions(new Map(), [
      new Map([["gen", SETS_OUT]]),
      new Map([["gen", other]]),
    ]);

    expect(table.has("gen")).toBe(true);
    expect(table.get("gen")).toBeUndefined();
  });

  it("get prefers the own table over the sourced ones", () => {
    const own: FunctionNames = new Map();
    const table = new LayeredFunctions(new Map([["gen", own]]), [new Map([["gen", SETS_OUT]])]);

    expect(table.get("gen")).toBe(own);
  });
});
