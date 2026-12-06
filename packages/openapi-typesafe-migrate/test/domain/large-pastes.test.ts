import { describe, expect, it } from "vitest";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makeText } from "../../src/domain/make-scripts/make-text.js";
import { PasteSizes } from "../../src/domain/make-scripts/paste-sizes.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { Span } from "../../src/domain/source/span.js";

/**
 * Make pastes the values of shell syntax into a recipe line (pasted-values.ts), and the text it
 * builds may grow faster than the file: values that double at each level, a value nested deeper
 * than the tool pastes, a value that reaches itself. Such a reference is not pasted; the line
 * gets a step that names it, and no rename on the line is made from a read of the reference as
 * one word (ADR-048, step 5 review round 2).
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

const LARGE_PASTE_STEP = { kind: "uncertain-make-text", cause: "large-paste" };

describe("migrateMakefile with a value too large to paste", () => {
  it.each([
    ["values that double 15 levels", doubling(15), "Makefile:18"],
    ["a chain of values 17 deep", chain(17), "Makefile:20"],
    [
      "values that reach each other",
      `A = cd . ; ${use("B")}\nB = npx ; ${use("A")}\ngen:\n\t${use("A")} -it\n`,
      "Makefile:4",
    ],
  ])(
    "migrateMakefile names the line of %s in a step and renames nothing there",
    (_, text, line) => {
      const result = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

      expect(result.manualSteps).toContainEqual(
        expect.objectContaining({ ...LARGE_PASTE_STEP, location: line }),
      );
      expect(result.changes.map((change) => "location" in change && change.location)).not.toContain(
        line,
      );
    },
  );

  it.each([
    ["values that double 3 levels", doubling(3), "Makefile:6"],
    ["a chain of values 15 deep", chain(15), "Makefile:18"],
  ])("migrateMakefile pastes %s and renames the flag there", (_, text, line) => {
    const result = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(result.changes).toContainEqual({
      kind: "flag-renamed",
      location: line,
      from: "-it",
      to: "--immutable",
    });
    expect(result.manualSteps).not.toContainEqual(expect.objectContaining(LARGE_PASTE_STEP));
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
  };
  // Only valueAt is read by PasteSizes.
  const sizes = new PasteSizes(make, words as never);

  it("sizeOf counts an escape as one character and a value it pastes in full", () => {
    expect(sizes.sizeOf([rangeOf("x$$y \\# z")])).toEqual({ length: 7, depth: 1 });
  });

  it("sizeOf adds each pasted value, an unknown reference as written, and one level deeper", () => {
    expect(sizes.sizeOf([rangeOf("$(A) $(A) $(C)")])).toEqual({ length: 20, depth: 2 });
  });

  it("sizeOf joins the ranges of a value with one blank each", () => {
    expect(sizes.sizeOf([rangeOf("x$$y"), rangeOf("z\n")])).toEqual({ length: 6, depth: 1 });
  });
});
