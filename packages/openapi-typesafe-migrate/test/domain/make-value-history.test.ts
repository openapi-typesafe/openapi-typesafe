import { describe, expect, it } from "vitest";
import {
  type MakeAlternatives,
  type MakeChain,
  UNSET_CHAIN,
  UNSET_VALUE,
} from "../../src/domain/make-chains.js";
import { MakeValueHistory } from "../../src/domain/make-value-history.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

/** A value made of the text of the assignment at `index`. */
const piece = (index: number): MakeChain => ({
  segments: [{ kind: "piece", index }],
  isProtected: false,
});
const value = (index: number): MakeAlternatives => [piece(index)];

/**
 * A Makefile of 30,000 assignments ran out of memory before: every assignment kept a copy of
 * every variable's value. How the time grows is checked in makefile-growth.test.ts.
 */
const LARGE_FILE_ASSIGNMENTS = 5000;
/** Large inputs take seconds when the whole suite runs with coverage on a busy machine. */
const LARGE_INPUT_TIMEOUT_MS = 60_000;

describe("MakeValueHistory", () => {
  it("MakeValueHistory gives each place the last value before it", () => {
    const history = new MakeValueHistory(new Map());
    const first = history.place();
    history.set("A", value(0));
    const second = history.place();
    history.set("A", value(1));

    expect(history.valuesAt("A", first)).toEqual(UNSET_VALUE);
    expect(history.valuesAt("A", second)).toEqual(value(0));
    expect(history.finalValues("A")).toEqual(value(1));
  });

  it("MakeValueHistory starts with the values it is given", () => {
    const history = new MakeValueHistory(new Map([["A", value(7)]]));

    expect(history.valuesAt("A", history.place())).toEqual(value(7));
  });

  it("MakeValueHistory merges the branches of a block and the value before it", () => {
    const history = new MakeValueHistory(new Map());
    history.set("A", value(0));
    history.addConditional({ start: 0, kind: "if" });
    history.set("A", value(1));
    const inBranch = history.place();
    history.addConditional({ start: 0, kind: "else-if" });
    const inNextBranch = history.place();
    history.set("A", value(2));
    history.addConditional({ start: 0, kind: "endif" });

    expect(history.valuesAt("A", inBranch)).toEqual(value(1));
    expect(history.valuesAt("A", inNextBranch)).toEqual(value(0));
    expect(history.finalValues("A")).toEqual([piece(1), piece(2), piece(0)]);
  });

  it("MakeValueHistory drops the value before a block that has an else", () => {
    const history = new MakeValueHistory(new Map());
    history.set("A", value(0));
    history.addConditional({ start: 0, kind: "if" });
    history.set("A", value(1));
    history.addConditional({ start: 0, kind: "else" });
    history.set("A", value(2));
    history.addConditional({ start: 0, kind: "endif" });

    expect(history.finalValues("A")).toEqual([piece(1), piece(2)]);
  });

  it("MakeValueHistory gives an unread include of a branch to that branch and after the block", () => {
    const history = new MakeValueHistory(new Map());
    history.set("A", value(0));
    history.addConditional({ start: 0, kind: "if" });
    history.addUnreadInclude();
    const inBranch = history.place();
    history.addConditional({ start: 0, kind: "else" });
    const inNextBranch = history.place();
    history.addConditional({ start: 0, kind: "endif" });

    expect(history.valuesAt("A", inBranch)).toEqual([piece(0), UNSET_CHAIN]);
    expect(history.valuesAt("A", inNextBranch)).toEqual(value(0));
    expect(history.finalValues("A")).toEqual([piece(0), UNSET_CHAIN]);
  });

  it("MakeValueHistory keeps a value that every branch sets after an unread include", () => {
    const history = new MakeValueHistory(new Map());
    history.addConditional({ start: 0, kind: "if" });
    history.addUnreadInclude();
    history.set("A", value(1));
    history.addConditional({ start: 0, kind: "else" });
    history.set("A", value(2));
    history.addConditional({ start: 0, kind: "endif" });

    expect(history.finalValues("A")).toEqual([piece(1), piece(2)]);
    expect(history.finalValues("B")).toEqual(UNSET_VALUE);
  });

  it("MakeValueHistory gives an unread include of a nested block to the block around it", () => {
    const history = new MakeValueHistory(new Map());
    history.set("A", value(0));
    history.addConditional({ start: 0, kind: "if" });
    history.addConditional({ start: 0, kind: "if" });
    history.addUnreadInclude();
    history.addConditional({ start: 0, kind: "endif" });
    const afterNested = history.place();
    history.addConditional({ start: 0, kind: "else" });
    const inNextBranch = history.place();
    history.addConditional({ start: 0, kind: "endif" });

    expect(history.valuesAt("A", afterNested)).toEqual([piece(0), UNSET_CHAIN]);
    expect(history.valuesAt("A", inNextBranch)).toEqual(value(0));
  });

  it("MakeValueHistory gives an unread include before a block to its branches", () => {
    const history = new MakeValueHistory(new Map());
    history.set("A", value(0));
    history.addUnreadInclude();
    history.addConditional({ start: 0, kind: "if" });

    expect(history.valuesAt("A", history.place())).toEqual([piece(0), UNSET_CHAIN]);
  });

  it("MakeValueHistory closes the blocks a file leaves open, and passes over a stray end", () => {
    const history = new MakeValueHistory(new Map());
    history.addConditional({ start: 0, kind: "endif" });
    history.addConditional({ start: 0, kind: "else" });
    history.addConditional({ start: 0, kind: "if" });
    history.set("A", value(1));
    history.closeAll();

    expect(history.isConditional).toBe(false);
    expect(history.finalValues("A")).toEqual([piece(1), UNSET_CHAIN]);
  });
});

describe("migrateMakefile and a large Makefile", () => {
  it(
    "migrateMakefile reads a Makefile of thousands of assignments",
    () => {
      const assignments = Array.from({ length: LARGE_FILE_ASSIGNMENTS }, (_, at) => `B${at} = x`);
      const text = lines(
        "GEN := npx openapi-typescript",
        ...assignments,
        "gen:",
        `\t${use("GEN")} -it`,
      );
      const result = migrateMakefile(text, "Makefile");

      expect(result.text).toBe(
        text.replace("openapi-typescript", "openapi-typesafe").replace("-it", "--immutable"),
      );
    },
    LARGE_INPUT_TIMEOUT_MS,
  );
});
