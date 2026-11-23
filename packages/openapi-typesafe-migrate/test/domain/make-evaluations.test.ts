import { describe, expect, it } from "vitest";
import { evaluatedAssignments, evaluatedText } from "../../src/domain/make-evaluations.js";
import { type MakeAssignment, readMakeLines } from "../../src/domain/make-lines.js";

/**
 * A Makefile's evaluated text is read whole for its migration (`evaluatedText`) and part by part
 * for the values at its include lines (`evaluatedAssignments`). Both follow one rule; here seeded
 * Makefiles, cut into parts at random places between whole forms, give the same assignments
 * either way, so a change to one reading that the other does not share fails.
 */

const SEED = 19;
const MAKEFILE_COUNT = 200;
const MAX_FORMS = 12;
/** The chance that a part ends after a form. */
const CUT_CHANCE = 0.4;

const FORMS = [
  "GEN := npx a",
  "define RULE\nX := $$(GEN) -it\nendef",
  "$(eval $(RULE))",
  "$(eval Y := 1)",
  "$(eval $(value RULE))",
  "$(eval $(call RULE,x))",
  "RULE += Z := 2",
  "TPL = W := 3",
  "$(eval $(TPL))",
  `\${eval \${TPL}}`,
  "TPL := V := 4",
  "OTHER = U := 5",
];

/** A seeded generator (mulberry32), so every run builds the same Makefiles. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A Makefile of random forms, as the texts of its parts in order. */
function partsOf(random: () => number): string[] {
  const parts = [""];
  const count = 1 + Math.floor(random() * MAX_FORMS);
  for (let index = 0; index < count; index += 1) {
    const form = FORMS[Math.floor(random() * FORMS.length)] ?? "";
    parts[parts.length - 1] += `${form}\n`;
    if (random() < CUT_CHANCE) {
      parts.push("");
    }
  }
  return parts;
}

/** The assignments as names at their offsets, in the order of the text. */
const placed = (assignments: readonly MakeAssignment[]): string[] =>
  assignments
    .map(({ name, start }) => ({ name, start }))
    .sort((left, right) => left.start - right.start)
    .map(({ name, start }) => `${name}@${start}`);

/** The evaluated assignments of a Makefile read whole. */
function readWhole(text: string): string[] {
  return placed(evaluatedText(text, readMakeLines(text)).lines.assignments);
}

/** The evaluated assignments of a Makefile read part by part as its text grows. */
function readByParts(parts: readonly string[]): string[] {
  const reader = evaluatedAssignments();
  const found: MakeAssignment[] = [];
  let text = "";
  for (const part of parts) {
    const from = text.length;
    text += part;
    found.push(...reader(text, from, readMakeLines(text, { from })));
  }
  return placed(found);
}

describe("evaluated text", () => {
  it("evaluatedAssignments over parts gives the assignments evaluatedText gives whole", () => {
    const random = seededRandom(SEED);
    const makefiles = Array.from({ length: MAKEFILE_COUNT }, () => partsOf(random));

    const differing = makefiles.filter(
      (parts) => readByParts(parts).join() !== readWhole(parts.join("")).join(),
    );

    expect(differing).toEqual([]);
  });

  it("evaluatedText expands only the values that a reference other than value reads", () => {
    const text = "A = X := 1\nB = Y := 2\n$(eval $(A))\n$(eval $(value B))\n";

    const { expanded } = evaluatedText(text, readMakeLines(text));

    expect(expanded.map(({ start, end }) => text.slice(start, end).trim())).toEqual([
      "$(A)",
      "$(value B)",
      "X := 1",
    ]);
  });
});
