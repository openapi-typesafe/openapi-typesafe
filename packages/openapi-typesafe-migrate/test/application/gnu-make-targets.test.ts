import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, migratedMakefile } from "../support/gnu-make.js";

/**
 * Rule targets as GNU make reads them (`make -n`): the `%` of a pattern-specific variable.
 * The tool must rename exactly where make runs the generator.
 */

const GENERATOR = "npx openapi-typescript";
const OTHER = "docker compose run app";
const MIGRATED_RECIPE = "\t$(GEN) a.yaml --immutable\n";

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
    ["g%n%", "gen%", "gen%"],
    ["a\\%b", "a\\%b", "a%b"],
  ])("migrateProject reads %s for the target %s as make does", async (pattern, target, goal) => {
    const text = `GEN := ${OTHER}\n${pattern}: GEN := ${GENERATOR}\n${target}:\n\t$(GEN) a.yaml -it\n`;

    const isGenerator = makeOutput(text, {}, goal).includes(GENERATOR);
    const migrated = await migratedMakefile({ Makefile: text }, {});

    const isRenamed = migrated.text.includes(MIGRATED_RECIPE);
    expect({ isRenamed, steps: migrated.steps }).toEqual({ isRenamed: isGenerator, steps: [] });
  });
});
