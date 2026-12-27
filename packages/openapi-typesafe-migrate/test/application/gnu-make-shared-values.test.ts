import { describe, expect, it } from "vitest";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * Ordinary Makefiles that paste one value of shell syntax on many lines. Step 5 review round 2
 * bounded all text pasted into a file: a 20-line `define SETUP` used in 200 rules gave up to
 * 114 false steps, and the generator line after those uses lost its rename (rc.16 renamed it).
 * Since round 3 each value is read once and a use pastes only its first and last pipeline
 * (value-nodes.ts, shared-lists.ts). GNU make runs each file with stub programs, before and
 * after the migration: the generator gets the old words before, the new ones after, and the
 * tool gives no step. Round 4 shares the middle by its effects, not by a list of programs: the
 * same holds for checks that run node and git.
 */

const USES = 200;
const PACKAGES = 20;
const BEFORE = "RUN npx [openapi-typescript] [a.yaml] [-it]";
const AFTER = "RUN npx [openapi-typesafe] [a.yaml] [--immutable]";

const TEST_CHECK = (index: number): string => `test -d node_modules/pkg${index} || echo "m" >&2`;
/** A check by programs that no list names (round 4); a real run starts stubs of them. */
const PROGRAM_CHECK = (index: number): string =>
  `node scripts/check${index}.js || git status --short pkg${index}`;
const STUBS = ["node", "git"];
/** `define SETUP` of 20 checks, with `last` as its last line when given. */
function setupOf(check: (index: number) => string, last?: string): string {
  const checks = Array.from({ length: PACKAGES }, (_, index) => check(index));
  const lines = [...checks, ...(last === undefined ? [] : [last])];
  return `define SETUP\n${lines.join(" && \\\n")}\nendef\n`;
}
const rules = Array.from(
  { length: USES },
  (_, index) => `t${index}:\n\t$(SETUP)\n\techo t${index}\n`,
);

/** The cases with the checks `check` writes. */
const casesOf = (check: (index: number) => string, kind: string) => {
  const setup = (last?: string): string => setupOf(check, last);
  const cases: readonly (readonly [string, string, string])[] = [
    [
      "a generator line after the uses",
      `${setup()}${rules.join("")}gen:\n\t$(SETUP)\n\tnpx openapi-typescript a.yaml -it\n`,
      "gen",
    ],
    [
      "a generator on the line of a use",
      `${setup()}${rules.join("")}gen:\n\t$(SETUP) && npx openapi-typescript a.yaml -it\n`,
      "gen",
    ],
    [
      "a generator value after the uses",
      `GEN = cd api && npx openapi-typescript\n${setup()}${rules.join("")}` +
        "gen:\n\t$(SETUP)\n\t$(GEN) a.yaml -it\n",
      "gen",
    ],
    [
      "a generator in the value",
      `${setup("npx openapi-typescript a.yaml -it")}${rules.join("")}`,
      "t7",
    ],
  ];
  return cases.map(([name, text, goal]) => [`${name} (${kind})`, text, goal] as const);
};

const CASES = [...casesOf(TEST_CHECK, "test"), ...casesOf(PROGRAM_CHECK, "node and git")];

describe.skipIf(MAKE === undefined)("migrateProject and a value used on many lines", () => {
  it.each(CASES)("migrateProject renames %s with no step", async (_, text, goal) => {
    const files = { Makefile: text, "api/.keep": "" };
    const before = makeArguments(MAKE ?? "", { files, goal, stubs: STUBS });
    const migrated = await migratedMakefile(files, {});
    const after = makeArguments(MAKE ?? "", {
      files: { ...files, Makefile: migrated.text },
      goal,
      stubs: STUBS,
    });

    expect(before.stdout).toContain(BEFORE);
    expect({ runs: after.stdout.includes(AFTER), steps: migrated.steps }).toEqual({
      runs: true,
      steps: [],
    });
  });
});
