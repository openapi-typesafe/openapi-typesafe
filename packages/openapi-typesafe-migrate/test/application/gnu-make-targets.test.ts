import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * Rule targets and program paths, as GNU make reads them (`make -n`): the `%` of a
 * pattern-specific variable, and a path whose folder is an expansion. The tool must rename
 * exactly where make runs the generator, and report a path to its binary it cannot rename,
 * never pass over it.
 */

const GENERATOR = "npx openapi-typescript";
const OTHER = "docker compose run app";
const RECIPE = "gen:\n\t$(GEN) a.yaml -it\n";
const MIGRATED_RECIPE = "\t$(GEN) a.yaml --immutable\n";
/** What make prints when it runs the generator's binary from a folder. */
const BINARY_RUN = "/openapi-typescript a.yaml -it";

/** What `make -n -s` prints for the target `goal` of `text`, with `unlisted` beside it. */
function makeOutput(
  text: string,
  unlisted: Readonly<Record<string, string>>,
  goal = "gen",
): string {
  const run = makeDryRun(MAKE ?? "", { files: { ...unlisted, Makefile: text }, goal });
  expect(run.status).toBe(0);
  return run.stdout;
}

describe.skipIf(MAKE === undefined)("migrateProject and pattern-specific variables", () => {
  it.each([
    ["gen%", "gen", "gen"],
    ["gen%", "genx", "genx"],
    ["%.ts", ".ts", ".ts"],
    ["%.ts", "a.ts", "a.ts"],
    ["a%a", "aa", "aa"],
    ["a%a", "aba", "aba"],
    ["a\\%b%", "a\\%b1", "a%b1"],
    ["a\\%b%", "ab1", "ab1"],
    ["a\\%b", "a\\%b", "a%b"],
  ])("migrateProject reads %s for the target %s as make does", async (pattern, target, goal) => {
    const text = `GEN := ${OTHER}\n${pattern}: GEN := ${GENERATOR}\n${target}:\n\t$(GEN) a.yaml -it\n`;

    const isGenerator = makeOutput(text, {}, goal).includes(GENERATOR);
    const migrated = await migratedMakefile({ Makefile: text }, {});

    const isRenamed = migrated.text.includes(MIGRATED_RECIPE);
    expect({ isRenamed, steps: migrated.steps }).toEqual({ isRenamed: isGenerator, steps: [] });
  });

  it("migrateProject keeps a pattern rule's recipe that a pattern variable reaches for some goals", async () => {
    const text = `GEN := ${OTHER}\ng%n%: GEN := ${GENERATOR}\ngen%:\n\t$(GEN) a.yaml -it\n`;

    const forGenPercent = makeOutput(text, {}, "gen%").includes(GENERATOR);
    const forGenx = makeOutput(text, {}, "genx").includes(GENERATOR);
    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect({ forGenPercent, forGenx }).toEqual({ forGenPercent: true, forGenx: false });
    expect(migrated.text.includes(MIGRATED_RECIPE)).toBe(false);
    expect(migrated.steps.map(({ kind }) => kind)).toEqual(["variable-not-only-generator"]);
  });
});

/** Paths to the generator's binary whose folder is an expansion, in make's syntax. */
const EXPANDED_FOLDERS = [
  ["a make variable", "$(X)/openapi-typescript"],
  ["a braced shell variable", "$${X}/openapi-typescript"],
  ["a shell variable", "$$X/openapi-typescript"],
  ["a shell variable before node_modules", "$$X/node_modules/.bin/openapi-typescript"],
];

describe.skipIf(MAKE === undefined)("migrateProject and a binary path behind an expansion", () => {
  it.each(EXPANDED_FOLDERS)(
    "migrateProject renames or reports a recipe that runs the binary from %s",
    async (_, path) => {
      const text = `gen:\n\t${path} a.yaml -it\n`;

      const output = makeOutput(text, {});
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(output).toContain(BINARY_RUN);
      const isRenamed = migrated.text.includes("openapi-typesafe a.yaml --immutable");
      expect(isRenamed || migrated.steps.some(({ kind }) => kind === "old-name-in-command")).toBe(
        true,
      );
    },
  );

  it.each(EXPANDED_FOLDERS)(
    "migrateProject keeps the flags after an ignored file that runs the binary from %s",
    async (_, path) => {
      const text = `GEN := ${OTHER}\n-include .env.local\n${RECIPE}`;
      const unlisted = { ".env.local": `GEN := ${path}\n` };

      const output = makeOutput(text, unlisted);
      const migrated = await migratedMakefile({ Makefile: text }, unlisted);

      expect(output).toContain(BINARY_RUN);
      expect(migrated.text).toBe(text);
      expect(migrated.steps.map(({ kind }) => kind)).toContain("ignored-file-names-package");
    },
  );
});
