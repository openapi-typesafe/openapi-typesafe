import { describe, expect, it } from "vitest";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makeText } from "../../src/domain/make-scripts/make-text.js";
import { MAX_PASTED_TEXT } from "../../src/domain/make-scripts/paste-choices.js";
import { PasteSizes } from "../../src/domain/make-scripts/paste-sizes.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { Span } from "../../src/domain/source/span.js";

/**
 * Make pastes the values of shell syntax into a recipe line (pasted-values.ts). Each value is
 * read once, and a use pastes only its first and last pipeline (value-nodes.ts), so values that
 * double at each level paste in linear work and are renamed (ADR-048, step 5 review round 3),
 * through any depth (review round 13). Past the bounds of one use (a value that reaches itself,
 * a line longer than `MAX_PASTED_TEXT`) the reference is not pasted: the line of the reference
 * gets a step that names it, and no rename on the line is made from a read of it as one word.
 */

const use = (name: string): string => ["$(", name, ")"].join("");

/** Values that double at each of `levels` levels, run on line `levels + 3` with `-it`. */
function doubling(levels: number): string {
  const lines = Array.from(
    { length: levels },
    (_, index) => `V${index + 1} = ${use(`V${index}`)} ; ${use(`V${index}`)}\n`,
  );
  return `V0 = cd . ; npx openapi-typescript\n${lines.join("")}gen:\n\t${use(`V${levels}`)} a.yaml -it\n`;
}

/** A chain of `depth` values that each paste the next, run on its last line with `-it`. */
function chain(depth: number): string {
  const lines = Array.from(
    { length: depth },
    (_, index) => `A${index} = cd . ; ${use(`A${index + 1}`)}\n`,
  );
  return `${lines.join("")}A${depth} = npx openapi-typescript\ngen:\n\t${use("A0")} a.yaml -it\n`;
}

/** A value longer than one use may paste: a long quoted word, then the generator. */
const LONG_VALUE =
  `GEN = cp '${"x".repeat(MAX_PASTED_TEXT)}' . && npx openapi-typescript\n` +
  `gen:\n\t${use("GEN")} -it\n`;

const DEEP_PASTE_STEP = { kind: "uncertain-make-text", cause: "deep-paste" };
const migrated = (text: string) => migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);
const locations = (text: string) =>
  migrated(text).changes.map((change) => "location" in change && change.location);

describe("migrateMakefile with a value past the bounds of one use", () => {
  it.each([
    [
      "values that reach each other",
      `A = cd . ; ${use("B")}\nB = npx ; ${use("A")}\ngen:\n\t${use("A")} -it\n`,
      "Makefile:1",
    ],
    ["a value longer than one use pastes", LONG_VALUE, "Makefile:3"],
  ])(
    "migrateMakefile names the line of %s in a step and renames nothing there",
    (_, text, line) => {
      const result = migrated(text);

      expect(result.manualSteps).toContainEqual(
        expect.objectContaining({ ...DEEP_PASTE_STEP, location: line }),
      );
      expect(locations(text)).not.toContain(line);
    },
  );

  it.each([
    ["values that double 3 levels", doubling(3), "Makefile:6"],
    ["values that double 15 levels", doubling(15), "Makefile:18"],
    ["values that double 40 levels", doubling(40), "Makefile:43"],
    ["a chain of values 15 deep", chain(15), "Makefile:18"],
    ["a chain of values 17 deep", chain(17), "Makefile:20"],
  ])("migrateMakefile pastes %s and renames the flag there", (_, text, line) => {
    const result = migrated(text);

    expect(result.changes).toContainEqual({
      kind: "flag-renamed",
      location: line,
      from: "-it",
      to: "--immutable",
    });
    expect(result.manualSteps).toEqual([]);
  });
});

/** Many uses on the lines of one rule, of a value that pastes 1400 characters each. */
const GREPS = "grep -q x f ; ".repeat(100);
const LINES = 100;
const longRule = (value: string): string =>
  `${value}gen:\n${`\t${use("GEN")} a.yaml -it\n`.repeat(LINES)}`;

describe("migrateMakefile with a rule longer than one use pastes", () => {
  it.each([
    ["a value", `GEN = ${GREPS}npx openapi-typescript\n`],
    [
      "a value of each branch",
      `ifdef CI\nGEN = ${GREPS}npx openapi-typescript\nelse\nGEN = ${GREPS}cd . ; npx openapi-typescript\nendif\n`,
    ],
  ])("migrateMakefile pastes %s on each line within its own bound", (_, value) => {
    const result = migrated(longRule(value));
    const last = `Makefile:${value.split("\n").length - 1 + LINES + 1}`;

    expect(result.manualSteps).toEqual([]);
    expect(result.changes).toContainEqual({
      kind: "flag-renamed",
      location: last,
      from: "-it",
      to: "--immutable",
    });
  });
});

describe("migrateMakefile with the shared pipelines of a value", () => {
  // An unknown program with two words may copy one file into the other (`cd cd .`): the
  // reader keeps that as a possible write, which the shared pipelines may hold (round 4).
  it("migrateMakefile shares the pipelines of values that each paste the next twice", () => {
    const lines = Array.from(
      { length: 15 },
      (_, index) => `A${index} = cd . ; ${use(`A${index + 1}`)} ; cd ${use(`A${index + 1}`)}\n`,
    );
    const text = `${lines.join("")}A15 = npx openapi-typescript\ngen:\n${`\t${use("A0")} -it\n`.repeat(3)}`;

    expect(
      migrated(text).manualSteps.map((step) => step.kind === "uncertain-make-text" && step.cause),
    ).not.toContain("deep-paste");
  });

  const value = "V = cd . ; npx openapi-typescript b.yaml -it ; cd .\n";

  it.each([
    ["a line with no reference before the use", `${value}gen:\n\techo a\n\t${use("V")}\n`],
    [
      "a value that pastes it in a group",
      `${value}W = cd . ; ( ${use("V")} ) ; cd .\ngen:\n\t${use("W")}\n`,
    ],
    [
      "a value of each branch after a line with none",
      `ifdef CI\n${value}else\nV = cd b ; npx openapi-typescript b.yaml -it ; cd .\nendif\n` +
        `gen:\n\techo ${use("CI")}\n\t${use("V")}\n`,
    ],
  ])("migrateMakefile renames the generator of %s", (_, text) => {
    const result = migrated(text);

    expect(result.changes).toContainEqual(
      expect.objectContaining({ kind: "flag-renamed", from: "-it", to: "--immutable" }),
    );
    expect(result.manualSteps).toEqual([]);
  });

  it("migrateMakefile renames a generator in the shared pipelines once for all uses", () => {
    const result = migrated(`${value}a:\n\t${use("V")}\nb:\n\t${use("V")} && echo b\n`);

    expect(result.changes.filter((change) => change.kind === "flag-renamed")).toEqual([
      { kind: "flag-renamed", location: "Makefile:1", from: "-it", to: "--immutable" },
    ]);
    expect(result.manualSteps).toEqual([]);
  });
});

describe("PasteSizes", () => {
  const text = "A = x$$y \\# z\nB = $(A) $(A) $(C)\n";
  const make = makeText(text);
  const rangeOf = (value: string): Span => {
    const start = text.indexOf(value);
    return { start, end: start + value.length };
  };
  const words = {
    valueAt: (written: string): readonly Span[] | undefined =>
      written === use("A") ? [rangeOf("x$$y \\# z")] : undefined,
    valuesAt: (): undefined => undefined,
  };
  // Only valueAt and valuesAt are read by PasteSizes.
  const sizes = new PasteSizes(make, words as never);

  it("sizeOf counts an escape as one character and a value it pastes in full", () => {
    expect(sizes.sizeOf([rangeOf("x$$y \\# z")])).toEqual({
      length: 7,
      isSyntax: true,
      isBranched: false,
    });
  });

  it("sizeOf adds each pasted value, an unknown reference as written, and its syntax", () => {
    expect(sizes.sizeOf([rangeOf("$(A) $(A) $(C)")])).toEqual({
      length: 20,
      isSyntax: true,
      isBranched: false,
    });
  });

  it("sizeOf joins the ranges of a value with one blank each", () => {
    expect(sizes.sizeOf([rangeOf("x$$y"), rangeOf("z\n")])).toEqual({
      length: 6,
      isSyntax: true,
      isBranched: false,
    });
  });

  it("sizeOf finds no shell syntax in plain words", () => {
    expect(sizes.sizeOf([rangeOf("z")])).toEqual({ length: 1, isSyntax: false, isBranched: false });
  });
});

describe("PasteSizes and values per branch", () => {
  const text = "A = x ; y\nA2 = z\nB = $(A) w\n";
  const make = makeText(text);
  const rangeOf = (value: string): Span => {
    const start = text.indexOf(value);
    return { start, end: start + value.length };
  };
  const words = {
    valueAt: (): undefined => undefined,
    valuesAt: (written: string): Span[][] | undefined =>
      written === use("A") ? [[rangeOf("x ; y")], [rangeOf("z")]] : undefined,
  };
  const sizes = new PasteSizes(make, words as never);

  it("sizeOf marks a value branched when a branch of a reference writes shell syntax", () => {
    expect(sizes.sizeOf([rangeOf("$(A) w")])).toEqual({
      length: 6,
      isSyntax: false,
      isBranched: true,
    });
  });

  it("sizeOf keeps the size of each branch as a value of its own", () => {
    expect(sizes.sizeOf([rangeOf("z")])).toEqual({ length: 1, isSyntax: false, isBranched: false });
  });
});
