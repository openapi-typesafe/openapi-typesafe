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
    // Review of the simplification, round 3 (caller.json): every caller is known, none passes.
    [
      "a function whose callers pass no old flag",
      'gen() { npx openapi-typescript "$@"; }\ngen a.yaml\n',
    ],
    ['a script whose "$1" is the spec', '#!/bin/sh\nnpx openapi-typescript "$1" -o out.ts\n'],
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

describe("a workspace runner that passes words to a package's script that runs the generator", () => {
  const PACKAGE = JSON.stringify({
    name: "a",
    devDependencies: { "openapi-typescript": "^7" },
    scripts: { gen: "openapi-typescript a.yaml -o x.ts", test: "vitest" },
  });
  const root = (gen: string) => JSON.stringify({ workspaces: ["packages/*"], scripts: { gen } });

  it.each([
    ["pnpm --filter a gen -- -it"],
    ["yarn workspace a gen -it"],
    ["npm run gen --workspaces -- -it"],
    ["turbo run gen -- -it"],
    ["nx run a:gen -- -it"],
    ["lerna run gen -- -it"],
  ])("migrateProject gives a step at the root script %j", async (gen) => {
    const files = { "package.json": root(gen), "packages/a/package.json": PACKAGE };

    const migrated = await migratedMakefile(files, {});

    expect(callerSteps(migrated.allSteps)).toEqual([
      { kind: "caller-arguments", location: "scripts.gen", flags: ["-it"] },
    ]);
  });

  it.each([["pnpm -r gen"], ["turbo run gen"], ["lerna run gen"], ["pnpm -r test -- --run"]])(
    "migrateProject gives no step for %j, which passes no old flag",
    async (gen) => {
      const files = { "package.json": root(gen), "packages/a/package.json": PACKAGE };

      const migrated = await migratedMakefile(files, {});

      expect(callerSteps(migrated.allSteps)).toEqual([]);
    },
  );
});

/**
 * A whole variable after the generator that the file gives no value may hold old flags
 * (coordinator answer on at-lit-plus-unknown; ADR-048, item 6: a step unless proven safe). It
 * blocks the rename like `$F` of known flags; the step names it as the file writes it.
 */
describe("a generator word that the file gives no value", () => {
  const BRACED_FLAGS = "{FLAGS}";
  const keptStep = (blockedBy: string) => [
    expect.objectContaining({ kind: "old-name-in-command", blockedBy }),
  ];

  it.each([
    [
      "Makefile",
      "gen:\n\tnpx openapi-typescript a.yaml $(ARGS)\nci:\n\t$(MAKE) gen ARGS=-it\n",
      "$(ARGS)",
    ],
    ["justfile", "gen *args:\n    npx openapi-typescript a.yaml {{args}}\n", "{{args}}"],
    [
      "Taskfile.yml",
      "version: '3'\ntasks:\n  gen:\n    cmds:\n      - npx openapi-typescript a.yaml {{.CLI_ARGS}}\n",
      "{{.CLI_ARGS}}",
    ],
    ["gen.sh", `npx openapi-typescript a.yaml -it "$${BRACED_FLAGS}"\n`, `"$${BRACED_FLAGS}"`],
  ])(
    "migrateProject keeps the name and flags of %s and names the word",
    async (path, text, word) => {
      const migrated = await migratedMakefile({ [path]: text }, {});

      expect(migrated.files[path]).toBe(text);
      expect(migrated.allSteps).toEqual(keptStep(word));
    },
  );

  it.each([
    ["the spec", "npx openapi-typescript $SPEC -it\n"],
    ["the value of -o", "npx openapi-typescript a.yaml -o $OUT -it\n"],
    ["the value of --output=", "npx openapi-typescript a.yaml --output=$OUT -it\n"],
    ["a variable the file sets", "OUT=x.ts\nnpx openapi-typescript a.yaml $OUT -it\n"],
  ])("migrateProject renames the generator with %s as a variable", async (_, text) => {
    const migrated = await migratedMakefile({ "gen.sh": text }, {});

    expect(migrated.files["gen.sh"]).toContain("openapi-typesafe");
    expect(migrated.files["gen.sh"]).toContain("--immutable");
    expect(migrated.allSteps).toEqual([]);
  });

  it.skipIf(BASH5 === undefined)(
    "bash runs the kept generator with the flags of FLAGS",
    async () => {
      const text = 'FLAGS="$1"\nnpx openapi-typescript a.yaml $FLAGS\n';
      const before = run({ "gen.sh": text }, [BASH5 ?? "", "gen.sh", "-it"]);

      const migrated = await migratedMakefile({ "gen.sh": text }, {});
      const after = run({ "gen.sh": migrated.files["gen.sh"] ?? text }, [
        BASH5 ?? "",
        "gen.sh",
        "-it",
      ]);

      expect(before).toContain("[openapi-typescript] [a.yaml] [-it]");
      expect(after).toBe(before);
    },
  );

  it.skipIf(MAKE === undefined)("GNU make gives the sub-make's ARGS=-it to the generator", () => {
    const text =
      "gen:\n\t@npx openapi-typescript a.yaml $(ARGS)\nci:\n\t@$(MAKE) -s gen ARGS=-it\n";

    const made = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "ci" });

    expect(made.stdout).toContain("[openapi-typescript] [a.yaml] [-it]");
  });
});

describe("scriptCalls", () => {
  const scripts = { own: new Set(["g", "test"]), workspace: new Set(["g", "test"]) };

  it.each([
    [["npm", "run", "g", "--", "-it"], [["g", ["-it"], false]]],
    // The argv that npm 11 gives the script: it reads every option before `--` itself.
    [["npm", "--silent", "run", "g", "-it"], [["g", [], false]]],
    [["npm", "t", "-it"], [["test", [], false]]],
    [["npm", "run", "g", "-w", "a", "-it"], [["g", [], true]]],
    [["npm", "run", "g", "-w", "a", "x"], [["g", ["x"], true]]],
    [["npm", "-w", "a", "run", "g", "--", "-it"], [["g", ["-it"], true]]],
    [["npm", "run", "g", "foo", "-it", "bar"], [["g", ["foo", "bar"], false]]],
    [["npm", "run", "g", "x", "--", "-it"], [["g", ["x", "-it"], false]]],
    [["bun", "run", "--filter", "a", "g", "-it"], [["g", ["-it"], true]]],
    [["nx", "run", "a:g", "-it"], [["g", ["-it"], true]]],
    [["nx", "run-many", "-t", "g", "--projects", "a", "-it"], [["g", ["-it"], true]]],
    [["pnpm", "g", "-it"], [["g", ["-it"], false]]],
    [["pnpm", "--filter", "x", "run", "g", "-it"], [["g", ["-it"], true]]],
    [["pnpm", "-r", "g"], [["g", [], true]]],
    [["yarn", "g", "-it"], [["g", ["-it"], false]]],
    [["yarn", "workspace", "a", "g", "-it"], [["g", ["-it"], true]]],
    [["yarn", "workspaces", "foreach", "-A", "run", "g", "-it"], [["g", ["-it"], true]]],
    [["npm", "run", "g", "--workspaces", "--", "-it"], [["g", ["-it"], true]]],
    [["bun", "run", "g", "-it"], [["g", ["-it"], false]]],
    [["turbo", "run", "g", "--", "-it"], [["g", ["-it"], true]]],
    [["nx", "run", "a:g", "--", "-it"], [["g", ["-it"], true]]],
    [["nx", "g", "a", "--", "-it"], []],
    [["lerna", "run", "g", "--", "-it"], [["g", ["-it"], true]]],
    [
      ["run-s", "g -- -it", "test"],
      [
        ["g", ["-it"], false],
        ["test", [], false],
      ],
    ],
    [["CI=1", "npm", "run", "g"], [["g", [], false]]],
    [["npm", "g", "-it"], []],
    [["npx", "g", "-it"], []],
  ] as const)("scriptCalls of %j is %j", (values, expected) => {
    const calls = scriptCalls(values, scripts).map(({ name, passed, isWorkspace }) => [
      name,
      passed,
      isWorkspace,
    ]);

    expect(calls).toEqual(expected);
  });
});
