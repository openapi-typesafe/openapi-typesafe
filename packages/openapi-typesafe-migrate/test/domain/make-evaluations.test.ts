import { describe, expect, it } from "vitest";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { evaluatedAssignments, evaluatedText } from "../../src/domain/make-evaluations.js";
import { type MakeAssignment, readMakeLines } from "../../src/domain/make-lines.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import { seededRandom } from "../support/seeded-random.js";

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

describe("eval calls in eval text", () => {
  // Make expands eval text before eval reads it, so `$$(eval …)` there is a call that eval makes.
  it.each([
    ["inline", "$(eval $$(eval gen: ; npx openapi-typescript a.yaml -it))\n"],
    [
      "in a template",
      "define T\n$$(eval gen: ; npx openapi-typescript a.yaml -it)\nendef\n$(eval $(T))\n",
    ],
    ["two levels in", "$(eval $$(eval $$$$(eval gen: ; npx openapi-typescript a.yaml -it)))\n"],
    // A call that eval text writes runs while make expands that text.
    ["written in eval text", "$(eval X := $(eval gen: ; npx openapi-typescript a.yaml -it))\n"],
    [
      "after other text of a nested call",
      "$(eval $$(eval A := 1 $$$$(eval gen: ; npx openapi-typescript a.yaml -it)))\n",
    ],
  ])("migrateMakefile renames the generator of an eval call %s", (_, text) => {
    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(
      text.replace("openapi-typescript a.yaml -it", "openapi-typesafe a.yaml --immutable"),
    );
  });

  // Each level expands the text of the calls in it once more: `$$$$(GEN)` one level in and
  // `$$$$$$$$(GEN)` two levels in reach the recipe as make's `$(GEN)`, which the generator is.
  it.each([
    "GEN := npx openapi-typescript\n$(eval $$(eval gen: ; $$$$(GEN) a.yaml -it))\n",
    "GEN := npx openapi-typescript\n$(eval $$(eval $$$$(eval gen: ; $$$$$$$$(GEN) a.yaml -it)))\n",
  ])("migrateMakefile reads a make reference as each level leaves it: %s", (text) => {
    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(
      text.replace("npx openapi-typescript", "npx openapi-typesafe").replace("-it", "--immutable"),
    );
  });

  it.each([
    ["$(eval $$(eval gen: ; npx openapi-typescript$$$$$$$$V a.yaml -it))\n", "$$$$$$$$V"],
    ["$(eval $$(eval gen: ; npx $$$$$$$$(B)openapi-typescript a.yaml -it))\n", "$$$$$$$$(B)"],
  ])("migrateMakefile names the glued word of a nested eval call as written: %s", (text, glued) => {
    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    const word = glued.endsWith("V") ? `openapi-typescript${glued}` : `${glued}openapi-typescript`;
    expect(migrated.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", location: "Makefile:1", word }),
    ]);
  });
});

describe("an eval call written in eval text", () => {
  // Its text is expanded once, with the text around it: the shell gets `$(B)openapi-typescript`,
  // a program the tool cannot name. Expanded twice, it would be make's empty `$(B)`.
  it("migrateMakefile names $$$$(B)openapi-typescript and renames nothing", () => {
    const text = "$(eval X := $(eval gen: ; npx $$$$(B)openapi-typescript a.yaml -it))\n";

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      { kind: "old-name-in-command", location: "Makefile:1", word: "$$$$(B)openapi-typescript" },
    ]);
  });

  // Two levels below a written call, eight `$` are expanded three times, so the recipe gets
  // make's `$(GEN)`, which the generator is.
  it("migrateMakefile reads a make reference two levels below a written call", () => {
    const text =
      "GEN := npx openapi-typescript\n" +
      "$(eval X := $(eval $$(eval Y := $$$$(eval gen: ; $$$$$$$$(GEN) a.yaml -it))))\n";

    const migrated = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(migrated.text).toBe(
      text.replace("npx openapi-typescript", "npx openapi-typesafe").replace("-it", "--immutable"),
    );
  });
});

describe("eval text that starts a word with an escaped expansion", () => {
  // Make's expansion leaves blanks before the `$` that are left; the step still names the run.
  it.each([
    "define T\ngen:\n\tnpx $$$$(B)openapi-typescript a.yaml -it\nendef\n$(eval $(T))\n",
    "$(eval gen: ; npx $$$$(B)openapi-typescript a.yaml -it)\n",
  ])("migrateMakefile names $$$$(B)openapi-typescript whole: %s", (text) => {
    const steps = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps;

    expect(steps.map((step) => (step.kind === "old-name-in-command" ? step.word : ""))).toEqual([
      "$$$$(B)openapi-typescript",
    ]);
  });
});
