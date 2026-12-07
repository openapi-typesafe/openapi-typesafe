import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { scriptCalls } from "../../src/domain/package-script-calls.js";
import { BASH5 } from "../support/bash-oracle.js";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * Words a caller passes on to a body that runs the generator reach the generator, which the tool
 * renames: the caller's `-it` then goes to the new generator. The tool does not rename the
 * caller's words (ADR-048: a step unless proven safe), so it gives a step there (review of the
 * simplification, round 2: mixed.json). Bash, GNU make and an npm stub run each case before
 * and after the migration: the new generator gets `-it`, and the step says so.
 */

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** A program that prints its name and argv. */
const ECHO_ARGV =
  '#!/bin/sh\nprintf "RUN %s" "$(basename "$0")"; for a in "$@"; do printf " [%s]" "$a"; done; echo\n';
/** An npm that runs `run <name> [--] <words>` as npm does: the words appended to the script. */
const NPM = [
  "#!/usr/bin/env node",
  'const { scripts } = require(process.cwd() + "/package.json");',
  "const [, name, ...rest] = process.argv.slice(2);",
  'const quoted = (word) => "\'" + word.replaceAll("\'", "\'\\\\\'\'") + "\'";',
  'const words = rest.filter((word) => word !== "--").map(quoted);',
  'const line = [scripts[name], ...words].join(" ");',
  'require("node:child_process").spawnSync("sh", ["-c", line], { stdio: "inherit" });',
].join("\n");

/** Runs a command in a folder with the files and stub programs, and returns what it prints. */
function run(files: Readonly<Record<string, string>>, command: readonly string[]): string {
  const folder = mkdtempSync(join(tmpdir(), "caller-arguments-"));
  folders.push(folder);
  mkdirSync(join(folder, "bin"));
  for (const name of ["npx", "openapi-typescript", "openapi-typesafe"]) {
    writeFileSync(join(folder, "bin", name), ECHO_ARGV);
    chmodSync(join(folder, "bin", name), 0o755);
  }
  writeFileSync(join(folder, "bin", "npm"), NPM);
  chmodSync(join(folder, "bin", "npm"), 0o755);
  for (const [path, text] of Object.entries(files)) {
    writeFileSync(join(folder, path), text);
  }
  const env = { ...process.env, PATH: `${join(folder, "bin")}:${process.env.PATH ?? ""}` };
  const [program = "", ...args] = command;
  return spawnSync(program, args, { cwd: folder, env, encoding: "utf8" }).stdout;
}

const callerSteps = (steps: readonly { kind: string }[]) =>
  steps.filter(({ kind }) => kind === "caller-arguments");

describe.skipIf(BASH5 === undefined)("a shell body that passes its caller's words on", () => {
  it.each([
    ['a function with "$@"', 'gen() { npx openapi-typescript "$@"; }\ngen a.yaml -it\n'],
    ["an alias", "shopt -s expand_aliases\nalias gen='npx openapi-typescript'\ngen a.yaml -it\n"],
  ])(
    "migrateProject gives a step for %s, whose caller's -it reaches the generator",
    async (_, text) => {
      const before = run({ "gen.sh": text }, [BASH5 ?? "", "gen.sh"]);
      const migrated = await migratedMakefile({ "gen.sh": text }, {});
      const after = run({ "gen.sh": migrated.files["gen.sh"] ?? "" }, [BASH5 ?? "", "gen.sh"]);

      expect(before).toContain("[openapi-typescript] [a.yaml] [-it]");
      expect(after).toContain("[openapi-typesafe] [a.yaml] [-it]");
      expect(callerSteps(migrated.allSteps)).toEqual([
        expect.objectContaining({ flags: expect.arrayContaining(["-it"]) }),
      ]);
    },
  );

  it.each([
    ["a function that passes no word on", "gen() { npx openapi-typescript a.yaml; }\ngen\n"],
    ["a script that uses $1 in a file name", 'npx openapi-typescript "$1.yaml" -o "$1.ts"\n'],
    ["an alias used with no old flag", "alias gen='npx openapi-typescript'\ngen a.yaml\n"],
  ])("migrateProject gives no caller step for %s", async (_, text) => {
    const migrated = await migratedMakefile({ "gen.sh": text }, {});

    expect(callerSteps(migrated.allSteps)).toEqual([]);
  });
});

describe.skipIf(MAKE === undefined)("a make body that a $(call) passes words to", () => {
  it("migrateProject gives a step for $(1) as a word of the generator", async () => {
    const text = "run = @npx openapi-typescript a.yaml $(1)\ngen:\n\t$(call run,-it)\n";

    const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});
    const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

    expect(before.stdout).toContain("[openapi-typescript] [a.yaml] [-it]");
    expect(after.stdout).toContain("[openapi-typesafe] [a.yaml] [-it]");
    expect(callerSteps(migrated.steps)).toHaveLength(1);
  });

  it("migrateProject gives no caller step for $(1) inside a file name", async () => {
    const text =
      "define R\n$(1):\n\tnpx openapi-typescript $(1).yaml -o $(1).ts\nendef\n$(eval $(call R,a))\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(callerSteps(migrated.steps)).toEqual([]);
  });
});

describe("a package.json script that passes words to a script that runs the generator", () => {
  const manifest = (scripts: Record<string, string>) =>
    JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts });

  it("migrateProject gives a step at the caller of npm run, as npm appends -it", async () => {
    const text = manifest({ gen: "openapi-typescript a.yaml", ci: "npm run gen -- -it" });

    const before = run({ "package.json": text }, ["npm", "run", "ci"]);
    const migrated = await migratedMakefile({ "package.json": text }, {});
    const after = run({ "package.json": migrated.files["package.json"] ?? "" }, [
      "npm",
      "run",
      "ci",
    ]);

    expect(before).toContain("RUN openapi-typescript [a.yaml] [-it]");
    expect(after).toContain("RUN openapi-typesafe [a.yaml] [-it]");
    expect(callerSteps(migrated.allSteps)).toEqual([
      { kind: "caller-arguments", location: "scripts.ci", flags: ["-it"] },
    ]);
  });

  it("migrateProject gives no step for a caller that passes no old flag", async () => {
    const text = manifest({ gen: "openapi-typescript a.yaml", watch: "npm run gen -- --watch" });

    const migrated = await migratedMakefile({ "package.json": text }, {});

    expect(callerSteps(migrated.allSteps)).toEqual([]);
  });
});

describe("scriptCalls", () => {
  const scripts = new Set(["g", "test"]);

  it.each([
    [["npm", "run", "g", "--", "-it"], [{ name: "g", passed: ["-it"] }]],
    [["npm", "--silent", "run", "g", "-it"], [{ name: "g", passed: ["-it"] }]],
    [["npm", "t", "-it"], [{ name: "test", passed: ["-it"] }]],
    [["pnpm", "g", "-it"], [{ name: "g", passed: ["-it"] }]],
    [["pnpm", "--filter", "x", "run", "g", "-it"], [{ name: "g", passed: ["-it"] }]],
    [["yarn", "g", "-it"], [{ name: "g", passed: ["-it"] }]],
    [["bun", "run", "g", "-it"], [{ name: "g", passed: ["-it"] }]],
    [
      ["run-s", "g -- -it", "test"],
      [
        { name: "g", passed: ["-it"] },
        { name: "test", passed: [] },
      ],
    ],
    [["CI=1", "npm", "run", "g"], [{ name: "g", passed: [] }]],
    [["npm", "g", "-it"], []],
    [["npx", "g", "-it"], []],
  ])("scriptCalls of %j is %j", (values, expected) => {
    expect(scriptCalls(values, scripts)).toEqual(expected);
  });
});
