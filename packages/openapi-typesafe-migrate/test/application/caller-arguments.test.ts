import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { scriptCalls } from "../../src/domain/package-script-calls.js";
import { BASH5 } from "../support/bash-oracle.js";
import { linkShells, MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * Words a caller passes on to a body that runs the generator reach the generator, which the tool
 * renames: the caller's `-it` then goes to the new generator. Where the tool sees every caller
 * and the words reach the generator alone, it renames them (round 14); where a caller passes an
 * old flag it does not rename, the body keeps the old name, with a step at both ends (ADR-048,
 * "Groups of linked renames"). Bash, GNU make and an npm stub run each case before and after the
 * migration: the new generator gets the new flag, or the old one keeps the old flag.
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
  linkShells(join(folder, "bin"), BASH5);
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
  // Review of the simplification, round 14: a function's callers in the script are all seen, so
  // the old flags they pass are renamed there, with the generator's name.
  it.each([
    ['a function with "$@"', 'gen() { npx openapi-typescript "$@"; }\ngen a.yaml -it\n'],
    [
      "a function that passes on to another",
      'g() { npx openapi-typescript a.yaml "$@"; }\nf() { g "$@"; }\nf -it\n',
    ],
    ['a function with "$1"', 'f() { npx openapi-typescript a.yaml "$1"; }\nf -it\n'],
    // Call graph stage 1: a `shift` that runs once on every path moves the positions exactly.
    [
      "a function after a shift",
      'gen() { shift; npx openapi-typescript "$@"; }\ngen x a.yaml -it\n',
    ],
  ])("migrateProject renames the old flags at the callers of %s", async (_, text) => {
    const migrated = await migratedMakefile({ "gen.sh": text }, {});
    const after = run({ "gen.sh": migrated.files["gen.sh"] ?? "" }, [BASH5 ?? "", "gen.sh"]);

    expect(after).toContain("[openapi-typesafe] [a.yaml] [--immutable]");
    expect(callerSteps(migrated.allSteps)).toEqual([]);
  });

  it.each([
    [
      "a function that also reads its words elsewhere",
      'gen() { echo "$1"; npx openapi-typescript "$@"; }\ngen a.yaml -it\n',
    ],
    [
      "a function that glues a parameter into a word",
      'gen() { npx openapi-typescript "$1.yaml" "$2"; }\ngen a -it\n',
    ],
    [
      "a function after a shift in a branch",
      'gen() { [ -n "$1" ] && shift; npx openapi-typescript "$@"; }\ngen x a.yaml -it\n',
    ],
    [
      'a function with its own "set --"',
      'gen() { set -- a.yaml -it; npx openapi-typescript "$@"; }\ngen\n',
    ],
    ["an alias", "shopt -s expand_aliases\nalias gen='npx openapi-typescript'\ngen a.yaml -it\n"],
  ])(
    "migrateProject keeps the name for %s, whose caller's -it reaches the generator, with steps",
    async (_, text) => {
      const before = run({ "gen.sh": text }, [BASH5 ?? "", "gen.sh"]);
      const migrated = await migratedMakefile({ "gen.sh": text }, {});
      const after = run({ "gen.sh": migrated.files["gen.sh"] ?? text }, [BASH5 ?? "", "gen.sh"]);

      // The caller's -it is not renamed where it is written: the group keeps the old name, so
      // no generator gets the other's flags (ADR-048, "Groups of linked renames").
      expect(before).toContain("[openapi-typescript] [a.yaml] [-it]");
      expect(after).toContain("[openapi-typescript] [a.yaml] [-it]");
      expect(callerSteps(migrated.allSteps)).toEqual([
        expect.objectContaining({
          flags: expect.arrayContaining(["-it"]),
          keptAt: expect.any(String),
        }),
      ]);
      expect(migrated.allSteps).toContainEqual(
        expect.objectContaining({ kind: "old-name-in-command", calledWith: expect.anything() }),
      );
    },
  );

  it.each([
    ["a function that passes no word on", "gen() { npx openapi-typescript a.yaml; }\ngen\n"],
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

  // A word that glues a parameter to text is open ("One reading of words"), but here it is the
  // spec and the value of `-o`, where the generator takes no flag (flag-places.ts): callers the
  // tool cannot see need no step there.
  it("migrateProject gives no step for a script that uses $1 only in file names", async () => {
    const text = 'npx openapi-typescript "$1.yaml" -o "$1.ts"\n';

    const migrated = await migratedMakefile({ "gen.sh": text }, {});

    expect(callerSteps(migrated.allSteps)).toEqual([]);
  });
});

describe.skipIf(MAKE === undefined)("a make body that a $(call) passes words to", () => {
  it("migrateProject keeps $(1) of the generator whose $(call) passes -it, with steps", async () => {
    const text = "run = @npx openapi-typescript a.yaml $(1)\ngen:\n\t$(call run,-it)\n";

    const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});
    const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

    expect(before.stdout).toContain("[openapi-typescript] [a.yaml] [-it]");
    expect(after.stdout).toContain("[openapi-typescript] [a.yaml] [-it]");
    expect(callerSteps(migrated.steps)).toContainEqual(
      expect.objectContaining({ location: "Makefile:3", flags: ["-it"], keptAt: "Makefile:1" }),
    );
  });

  it("migrateProject renames $(1) of the generator whose $(call) passes no old flag", async () => {
    const text = "run = @npx openapi-typescript a.yaml $(1)\ngen:\n\t$(call run,--watch)\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});
    const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

    expect(after.stdout).toContain("[openapi-typesafe] [a.yaml] [--watch]");
  });

  // Make's `$@`, `$*` and `$<` name the target and its parts: no caller's words (a regression of
  // the third review of stage 1, which read them as the shell's `"$@"`).
  it.each([
    ["a pattern rule of the generator", "%.ts: %.yaml\n\tnpx openapi-typescript $< -o $@\n"],
    ["a rule of a variable program", "%.o: %.c\n\t$(CC) -MT $@ -MF d/$*.d -o $@ $<\n"],
  ])(
    "migrateProject gives no caller step for make's automatic variables in %s",
    async (_, text) => {
      const migrated = await migratedMakefile({ Makefile: text }, {});

      expect(callerSteps(migrated.steps)).toEqual([]);
    },
  );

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

  // The caller is in the same manifest and passes literal words, so it changes with the script.
  // The npm stub is a file with a `#!` line, which Windows does not run.
  it.skipIf(process.platform === "win32")(
    "migrateProject renames the -it the caller of npm run passes, as npm appends it",
    async () => {
      const text = manifest({ gen: "openapi-typescript a.yaml", ci: "npm run gen -- -it" });

      const before = run({ "package.json": text }, ["npm", "run", "ci"]);
      const migrated = await migratedMakefile({ "package.json": text }, {});
      const after = run({ "package.json": migrated.files["package.json"] ?? "" }, [
        "npm",
        "run",
        "ci",
      ]);

      expect(before).toContain("RUN openapi-typescript [a.yaml] [-it]");
      expect(after).toContain("RUN openapi-typesafe [a.yaml] [--immutable]");
      expect(callerSteps(migrated.allSteps)).toEqual([]);
    },
  );

  it("migrateProject keeps a script whose caller of npm run passes -it it cannot rename", async () => {
    const text = manifest({ gen: "openapi-typescript a.yaml", ci: "npm run gen -- -it $X" });

    const migrated = await migratedMakefile({ "package.json": text }, {});

    expect(migrated.files["package.json"]).toContain('"gen":"openapi-typescript a.yaml"');
    expect(callerSteps(migrated.allSteps)).toEqual([
      {
        kind: "caller-arguments",
        location: "package.json:1",
        flags: ["-it"],
        edge: "open-words",
        keptAt: "scripts.gen",
      },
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
      {
        kind: "caller-arguments",
        location: "package.json:1",
        flags: ["-it"],
        keptAt: "scripts.gen",
      },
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
    ["a variable the file sets", "OUT=x.ts\nnpx openapi-typescript a.yaml -o $OUT -it\n"],
  ])("migrateProject renames the generator with %s as a variable", async (_, text) => {
    const migrated = await migratedMakefile({ "gen.sh": text }, {});

    expect(migrated.files["gen.sh"]).toContain("openapi-typesafe");
    expect(migrated.files["gen.sh"]).toContain("--immutable");
    expect(migrated.allSteps).toEqual([]);
  });

  // `FLAGS` copies `$1` exactly (parameter-copies.ts), so it is decided as `$1` is: the
  // generator is renamed, and the callers the tool cannot see get the step for their flags.
  it.skipIf(BASH5 === undefined)(
    "migrateProject reads a copy of $1 as $1, with the step for its unseen callers",
    async () => {
      const text = 'FLAGS="$1"\nnpx openapi-typescript a.yaml $FLAGS\n';
      const before = run({ "gen.sh": text }, [BASH5 ?? "", "gen.sh", "--immutable"]);

      const migrated = await migratedMakefile({ "gen.sh": text }, {});
      const after = run({ "gen.sh": migrated.files["gen.sh"] ?? text }, [
        BASH5 ?? "",
        "gen.sh",
        "--immutable",
      ]);

      expect(before).toContain("[openapi-typescript] [a.yaml] [--immutable]");
      expect(after).toContain("[openapi-typesafe] [a.yaml] [--immutable]");
      expect(callerSteps(migrated.allSteps)).toEqual([
        expect.objectContaining({ edge: "no-visible-caller" }),
      ]);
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

/** A manifest with the generator and one script. */
const manifestWith = (script: string) =>
  JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts: { gen: script } });

// Review of the simplification, round 14: the steps of `$1` and `"$@"` name the old flags.
describe.skipIf(BASH5 === undefined)("the old flags a script's step names", () => {
  // Review of the simplification, round 15: the step is at the place that passes the flag.
  it.each([
    [
      "a package.json script",
      { "package.json": manifestWith("sh gen.sh a.yaml -it") },
      "package.json:1",
    ],
    ["a recipe", { Makefile: "gen:\n\tsh gen.sh a.yaml -it\n" }, "Makefile:2"],
    [
      "a CI step",
      {
        ".github/workflows/a.yml":
          "on: push\njobs:\n  a:\n    steps:\n      - run: sh gen.sh -it\n",
      },
      ".github/workflows/a.yml:5",
    ],
  ])(
    'migrateProject names the -it that %s passes to the script\'s "$@" there',
    async (_, runs, at) => {
      const text = 'npx openapi-typescript "$@"\n';

      const migrated = await migratedMakefile({ "gen.sh": text, ...runs }, {});

      expect(callerSteps(migrated.allSteps)).toEqual([
        expect.objectContaining({ location: at, flags: ["-it"] }),
      ]);
    },
  );

  it.each([
    ['a function\'s "set --"', 'f() { set -- a.yaml -it; npx openapi-typescript "$@"; }\nf\n'],
    ['a "set --" that appends', 'set -- "$@" -it\nnpx openapi-typescript a.yaml "$@"\n'],
  ])("migrateProject names the -it of %s", async (_, text) => {
    const migrated = await migratedMakefile({ "gen.sh": text }, {});

    expect(callerSteps(migrated.allSteps)).toEqual([
      expect.objectContaining({ location: "gen.sh:1", flags: ["-it"] }),
    ]);
  });
});

// Review of the simplification, round 14: a program that a sourced file sets is decided with its
// flags at the use, as one the script sets itself.
describe.skipIf(BASH5 === undefined)("a program from a sourced file", () => {
  const GEN = ". ./lib.sh\n$CMD a.yaml -it\n";

  it("migrateProject renames the flags of a sourced value that runs the generator", async () => {
    const files = { "gen.sh": GEN, "lib.sh": 'CMD="npx openapi-typescript"\n' };

    const migrated = await migratedMakefile(files, {});
    const after = run({ ...files, ...migrated.files }, [BASH5 ?? "", "gen.sh"]);

    expect(after).toContain("[openapi-typesafe] [a.yaml] [--immutable]");
  });

  it("migrateProject names the flags where another value may run", async () => {
    const lib = 'CMD="npx other"\n[ -n "$X" ] || CMD="npx openapi-typescript"\n';

    const migrated = await migratedMakefile({ "gen.sh": GEN, "lib.sh": lib }, {});

    expect(migrated.files["gen.sh"] ?? GEN).toBe(GEN);
    expect(migrated.allSteps).toContainEqual(
      expect.objectContaining({ kind: "variable-not-only-generator", flags: ["-it"] }),
    );
  });
});
