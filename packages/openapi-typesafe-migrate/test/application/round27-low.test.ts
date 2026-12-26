import { describe, expect, it } from "vitest";
import { flagStepMessage } from "../../src/application/flag-step-messages.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The low findings of round 27: renames the tool can prove (an exact old flag, a
 * run through env-cmd, an alias the file uses), places the CI platform reads as labels, and a
 * caller's note that names a kept place the plan renamed after all.
 */

const MANIFEST = { devDependencies: { "openapi-typescript": "^7" } };
const manifest = (scripts: Record<string, string>) =>
  `${JSON.stringify({ ...MANIFEST, scripts }, undefined, 2)}\n`;
const plain = `${JSON.stringify(MANIFEST)}\n`;

/** The migration of a project with these files. */
const migrated = (files: Record<string, string>) => migratedMakefile(files, {});

describe("flagStepMessage and a short group with a value", () => {
  // Version 7 had only -t, -c and -o as short flags (rounds/r28/v7-parse.mjs).
  it.each([
    ["-it=true", "(-i does nothing, -t is --export-type)"],
    ["-ap=true", "(-a does nothing, -p does nothing)"],
  ])("flagStepMessage names what version 7 read %s as", (flag, meaning) => {
    const message = flagStepMessage({ kind: "old-flag-left", location: "gen.sh:1", flag });

    expect(message).toContain(meaning);
  });
});

describe("migrateProject and the low findings of round 27", () => {
  // Round 28: openapi-typescript 7 ignored these spellings (rounds/r28/v7-parse.mjs), so a rename
  // would turn on an option that did nothing; each is a step, and only the exact word renames.
  it.each([
    ["--immutableTypes"],
    ["--supportArrayLength=true"],
    ["--immutable-types=true"],
    ["--redoc=r.yaml"],
    ["-it=true"],
    ["--no-immutable-types"],
    ["--no-supportArrayLength"],
  ])("migrateProject keeps %s, which version 7 ignored, with a step", async (flag) => {
    const gen = `npx openapi-typescript a.yaml ${flag}\n`;

    const result = await migrated({ "package.json": plain, "gen.sh": gen });

    expect(result.files["gen.sh"]).toBe(`npx openapi-typesafe a.yaml ${flag}\n`);
    expect(result.allSteps.map(({ kind }) => kind)).toEqual(["old-flag-left"]);
  });

  it.each([
    ["--immutable-types", "--immutable"],
    ["-it", "--immutable"],
    ["--support-array-length", "--array-length"],
    ["--redoc", "--redocly"],
  ])("migrateProject renames the exact old flag %s", async (flag, renamed) => {
    const gen = `npx openapi-typescript a.yaml ${flag}\n`;

    const result = await migrated({ "package.json": plain, "gen.sh": gen });

    expect(result.files["gen.sh"]).toBe(`npx openapi-typesafe a.yaml ${renamed}\n`);
  });

  it("migrateProject renames a generator that env-cmd runs", async () => {
    const scripts = { types: "env-cmd -f .env openapi-typescript spec.json -o x.ts -it" };

    const result = await migrated({ "package.json": manifest(scripts) });

    expect(result.files["package.json"]).toContain("env-cmd -f .env openapi-typesafe spec.json");
    expect(result.allSteps).toEqual([]);
  });

  it.each([
    [".github/workflows/a.yml", `on: push\nconcurrency:\n  group: openapi-\${{ github.ref }}\n`],
    [".github/workflows/b.yml", "name: openapi-typescript types\non: push\njobs: {}\n"],
    [
      ".github/workflows/c.yml",
      "jobs:\n  a:\n    name: Types (openapi-typescript)\n    steps:\n      - name: Gen (openapi-typescript)\n        run: echo ok\n",
    ],
    [".buildkite/pipeline.yml", "steps:\n  - label: openapi-typescript types\n    command: x\n"],
  ])("migrateProject gives a label at %s no step", async (path, text) => {
    const result = await migrated({ "package.json": plain, [path]: text });

    expect(result.allSteps).toEqual([]);
  });

  it("migrateProject still gives a step for a command in an action's input", async () => {
    const text = [
      "jobs:\n  a:\n    steps:\n      - uses: x/y@v1\n        with:\n",
      "          name: npx openapi-typescript a.yaml\n",
    ].join("");

    const result = await migrated({ "package.json": plain, ".github/workflows/a.yml": text });

    expect(result.allSteps.map(({ kind }) => kind)).toEqual(["old-name-in-command"]);
  });

  it("migrateProject renames an alias that the file uses with no old flag", async () => {
    const text = "shopt -s expand_aliases\nalias gen='npx openapi-typescript a.yaml -it'\ngen\n";

    const result = await migrated({ "package.json": plain, "gen.sh": text });

    expect(result.files["gen.sh"]).toContain("alias gen='npx openapi-typesafe a.yaml --immutable'");
    expect(result.allSteps).toEqual([]);
  });

  it("migrateProject names no kept place that an open caller renamed after all", async () => {
    const justfile = 'set positional-arguments\ngen *a:\n    npx openapi-typescript a.yaml "$@"\n';

    const result = await migrated({ "package.json": manifest({ gen: "just gen -it" }), justfile });

    const callers = result.allSteps.filter(({ kind }) => kind === "caller-arguments");
    expect(result.files.justfile).toContain("npx openapi-typesafe a.yaml");
    expect(callers.some((step) => "keptAt" in step && step.keptAt !== undefined)).toBe(false);
  });
});
