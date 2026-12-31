import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { stepCoverage } from "../../src/application/step-coverage.js";
import { migratedMakefile } from "../support/gnu-make.js";

const READERS = { json: createJsonTextReader(), yaml: createYamlTextReader() };

/**
 * The accounting of ADR-048, "Fail closed", stage (b), on the forms the real corpus showed
 * (corpora/real, 2026-12-25). Each case is a small fixture of one form, written for this test:
 * a false step to cut (a lockfile or prose under a run of an unknown file, a block comment, a
 * duplicate line of a multi-line string) or a silent old name to give a step (an option with a
 * value between the launcher and the name, a quiet recipe line, a dependency selector key).
 */

const DEPENDENCIES = { devDependencies: { "openapi-typescript": "^7" } };
const MANIFEST = `${JSON.stringify(DEPENDENCIES, null, 2)}\n`;
const LEFT = "old-name-left";
/** The opening of a GitHub Actions expression, written apart so it is no template placeholder. */
const OPEN = ["$", "{{"].join("");
/** A script that runs a file it cannot name, so any script of the project may run. */
const RUNS_ANY_FILE = { "run.sh": 'sh "$1"\n' };

async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  return result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
    ...("alsoLines" in step && step.alsoLines !== undefined ? { alsoLines: step.alsoLines } : {}),
  }));
}

describe("migrateProject and the forms of the real corpus that must get a step", () => {
  it.each([
    [
      "a Windows launcher and package options",
      "gen.ps1",
      "npx.cmd --yes -p openapi-typescript@7 -p typescript@5 openapi-typescript $s -o b.ts\n",
      "pinned-package",
    ],
    [
      "a Windows package path",
      "check.ps1",
      "& .\\web\\node_modules\\.bin\\openapi-typescript.cmd a.json -o $out\n",
      "old-name-in-command",
    ],
    ["a quiet recipe line", "recipes/gen.inc", "gen:\n    @bunx openapi-typescript a.yaml\n", LEFT],
  ])("migrateProject reports the old name after %s", async (_, path, text, step) => {
    const steps = await migrated({ [path]: text });

    expect(steps.map(({ kind }) => kind)).toEqual([step]);
  });

  it("migrateProject reports a dependency selector key that names the old package", async () => {
    const rules = { allowedVersions: { "openapi-typescript>typescript": "6" } };
    const manifest = JSON.stringify(
      { ...DEPENDENCIES, pnpm: { peerDependencyRules: rules } },
      null,
      2,
    );

    const steps = await migrated({ "package.json": `${manifest}\n` });

    expect(steps).toContainEqual({ kind: LEFT, location: "package.json:8" });
  });

  it.each([
    ["a plain key", 'openapi-typescript>typescript: "6"', 1],
    ["a single-quoted key", "'openapi-typescript>typescript': '6'", 1],
    ["a key with a version", "openapi-typescript@7>typescript: 6", 1],
    ["a key of a parent package", "app>openapi-typescript: 7", 1],
    ["a key of the package alone", "openapi-typescript: 7", 0],
    ["a value with a path", "note: docs/openapi-typescript/index", 0],
  ])("migrateProject reads %s of a pnpm workspace file", async (_, line, count) => {
    const text = `peerDependencyRules:\n  allowedVersions:\n    ${line}\n`;

    const steps = await migrated({ "pnpm-workspace.yaml": text });

    expect(steps.filter(({ kind }) => kind === LEFT).length).toBe(count);
  });

  it("migrateProject names both the pinned package and the old program a launch runs", async () => {
    const gen = "npx -p openapi-typescript@7.0.0 openapi-typescript a.yaml -o b.ts";
    const manifest = JSON.stringify({ ...DEPENDENCIES, scripts: { gen } }, null, 2);

    const result = await migratedMakefile({ "package.json": `${manifest}\n` }, {});

    expect(result.allSteps).toContainEqual({
      kind: "pinned-package",
      location: "scripts.gen",
      name: "openapi-typescript",
      newVersion: "1.0.0",
      program: "openapi-typescript",
    });
  });

  it("migrateProject reports a multi-line TOML string at the line of its command", async () => {
    const text =
      '[deploy]\nrelease = """\nnpx --prefix w openapi-typescript \\\n  a.yaml -o b.ts\n"""\n';

    const steps = await migrated({ "mise.dev.toml": text });

    expect(steps.filter(({ kind }) => kind === LEFT)).toEqual([
      { kind: LEFT, location: "mise.dev.toml:3" },
    ]);
  });

  it("migrateProject counts the lines a TOML backslash joins before the command", async () => {
    const script = ["make \\", "  -j1 \\", "", "  all", "npx openapi-typescript a.yaml -o b.ts"];
    const text = `[deploy]\nrelease = """\n${script.join("\n")}\n"""\n`;

    const steps = await migrated({ "mise.dev.toml": text });

    expect(steps.filter(({ kind }) => kind === LEFT)).toEqual([
      { kind: LEFT, location: "mise.dev.toml:7" },
    ]);
  });
});

describe("migrateProject and the forms of the real corpus that need no step", () => {
  it("migrateProject leaves a lockfile alone where a script runs a file it cannot name", async () => {
    const lock = "packages:\n  /openapi-typescript@7.0.0:\n    resolution: {}\n";

    const steps = await migrated({ ...RUNS_ANY_FILE, "pnpm-lock.yaml": lock });

    expect(steps.filter(({ location }) => location?.startsWith("pnpm-lock.yaml"))).toEqual([]);
  });

  it("migrateProject leaves a program that a matrix of the run fills, named nowhere", async () => {
    const workflow = [
      "jobs:",
      "  t:",
      "    strategy:",
      `      matrix: ${OPEN} fromJSON(needs.p.outputs.m) }}`,
      "    steps:",
      `      - run: ${OPEN} matrix.suite }}`,
      "        env:",
      `          SUITE: ${OPEN} matrix.suite }}`,
      "  g:",
      "    steps:",
      "      - run: bash tools/install_openapi_typescript.sh",
      "",
    ].join("\n");

    const steps = await migrated({ ".github/workflows/ci.yml": workflow });

    expect(steps).toEqual([]);
  });

  it("migrateProject leaves a block comment that names the old package", async () => {
    const source = "/**\n * The shape of an `openapi-typescript` type.\n */\nexport type A = 1;\n";

    const steps = await migrated({ ...RUNS_ANY_FILE, "src/a.ts": source });

    expect(steps.filter(({ location }) => location?.startsWith("src/a.ts"))).toEqual([]);
  });

  it("migrateProject gives a document one step at its first command, prose none", async () => {
    const document = [
      "Types come from `openapi-typescript`.",
      "```sh",
      "npx openapi-typescript a.yaml -o b.ts",
      "```",
      "$ npx openapi-typescript c.yaml -o d.ts",
      "",
    ].join("\n");

    const steps = await migrated({ ...RUNS_ANY_FILE, "docs/api.md": document });

    expect(steps.filter(({ location }) => location?.startsWith("docs/api.md"))).toEqual([
      { kind: LEFT, location: "docs/api.md:3", alsoLines: [5] },
    ]);
  });
});

describe("stepCoverage and steps that name a line by its number", () => {
  it("stepCoverage covers the line of a kept command string, so it gets no second step", () => {
    const step = { kind: "command-string", line: 3, to: "npx openapi-typesafe a.yaml" } as const;
    const files = [{ path: "tools/gen.js", text: "a\nb\nc\n", steps: [step] }];

    const covers = stepCoverage(files, READERS);

    const name = { kind: "name", word: "openapi-typescript" } as const;
    expect([3, 2].map((line) => covers("tools/gen.js", line, name))).toEqual([true, false]);
  });
});

describe("migrateProject and one step for one command", () => {
  it("migrateProject gives a pinned launch over several lines one step for all its lines", async () => {
    // hmpps-court-cases-release-dates scripts/generate-api-type.sh:64-66
    const gen = [
      "npx --yes \\",
      '  -p "openapi-typescript@7.12.0" \\',
      '  openapi-typescript "$url" \\',
      "  | sed 's/;//g' > out.ts",
      "",
    ].join("\n");

    const result = await migratedMakefile({ "package.json": MANIFEST, "gen.sh": gen }, {});

    expect(result.allSteps).toEqual([
      {
        kind: "pinned-package",
        location: "gen.sh:2",
        name: "openapi-typescript",
        newVersion: "1.0.0",
        program: "openapi-typescript",
        through: "gen.sh:3",
      },
    ]);
  });

  it.each([
    [
      "gen:api",
      "pnpm dlx --package=openapi-typescript@7 --package=typescript@6 openapi-typescript",
    ],
    ["api:types", "npx -p openapi-typescript@7 openapi-typescript"],
    ["build:2", "npx -p openapi-typescript@7 openapi-typescript"],
  ])("migrateProject gives the script %s with a colon one step", async (name, launch) => {
    // Sarcastic-Soul/E-commerce-Sprinboot, ugogo/pixid-technical-test package.json
    const scripts = { [name]: `${launch} a.yaml -o b.ts` };
    const manifest = JSON.stringify({ ...DEPENDENCIES, scripts }, null, 2);

    const steps = await migrated({ "package.json": `${manifest}\n` });

    expect(steps).toEqual([{ kind: "pinned-package", location: `scripts.${name}` }]);
  });
});
