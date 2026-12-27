import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * An assignment that a command writes into a file (`echo "C=npx openapi-typescript …" >>
 * build.env`) is a value that a dotenv report, `source` or an `--env-file` loads, and a later
 * step may run it (round 27, gd-command). It is no printed text, so it keeps its step.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;

/** The places of the old-name-left steps of a project with one more file. */
async function leftSteps(path: string, text: string) {
  const result = await migratedMakefile({ "package.json": MANIFEST, [path]: text }, {});
  return result.allSteps.flatMap((step) =>
    step.kind === "old-name-left" && "location" in step ? [step.location] : [],
  );
}

const gitlab = (line: string) =>
  `a:\n  script:\n    - ${line}\n  artifacts:\n    reports:\n      dotenv: build.env\n`;

describe("migrateProject and assignments written into a file", () => {
  it.each([
    ['echo "C=npx openapi-typescript a.yaml -it" >> build.env'],
    ["echo 'C=npx openapi-typescript a.yaml' > vars.env"],
    ["printf 'C=npx openapi-typescript a.yaml\\n' >> build.env"],
  ])("migrateProject gives %s a step", async (line) => {
    expect(await leftSteps(".gitlab-ci.yml", gitlab(line))).toEqual([".gitlab-ci.yml:3"]);
  });

  it.each([
    ['echo "C=npx openapi-typescript a.yaml"'],
    ['echo "run npx openapi-typescript a.yaml" >> notes.txt'],
  ])("migrateProject reads %s as printed text", async (line) => {
    expect(await leftSteps(".gitlab-ci.yml", gitlab(line))).toEqual([]);
  });
});
