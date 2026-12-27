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

const COUNTED_CHAIN = 8000;
/**
 * The own-table reads one file of the chain may cost: two for each of the two names asked of
 * it, with room to spare; a walk of the whole chain per name costs thousands per file.
 */
const READS_PER_FILE = 6;

/** A file's own functions that counts the lookups made in it. */
class CountedTable implements FunctionTable {
  static reads = 0;
  private readonly names: ReadonlyMap<string, FunctionNames>;

  constructor(names: ReadonlyMap<string, FunctionNames>) {
    this.names = names;
  }

  has(name: string): boolean {
    CountedTable.reads += 1;
    return this.names.has(name);
  }

  get(name: string): FunctionNames {
    return this.names.get(name);
  }
}

/**
 * Reads a chain of files that each define `f<i>` calling `f<i+1>`, deepest first as the summaries
 * are built: each body asks the files it sources for the next function and for `npx`.
 */
function readFunctionChain(length: number): void {
  let below: FunctionTable = new Map();
  for (let index = length - 1; index >= 0; index -= 1) {
    const sourced = new LayeredFunctions(new Map(), [below]);
    sourced.has(`f${index + 1}`);
    sourced.has("npx");
    below = new LayeredFunctions(new CountedTable(new Map([[`f${index}`, SETS_OUT]])), [sourced]);
  }
}

describe("LayeredFunctions", () => {
  it("has in a chain of 8000 files that each define a function reads each file a few times", () => {
    CountedTable.reads = 0;

    readFunctionChain(COUNTED_CHAIN);

    expect(CountedTable.reads).toBeLessThanOrEqual(COUNTED_CHAIN * READS_PER_FILE);
  });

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
