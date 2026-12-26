import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the twenty-first review of the simplification (ADR-048, twenty-third review): the
 * docker and Compose CLI readers, which now fail closed on an option they do not know; the
 * old-name step in files the tool does not read, now a deny-list; Compose `extends`; runner
 * placeholders; a function that changes the folder, called in a loop; package removals; bun's
 * own commands; and text that is no command place. The text cases are in
 * review-round21-text-cases.test.ts.
 */

const DEPENDENCIES = { "openapi-typescript": "^7" };
const MANIFEST = JSON.stringify({ devDependencies: DEPENDENCIES });
const OLD_FLAG = "-it";
const NEW_FLAG = "--immutable";
const CALLER = "caller-arguments";
const LEFT = "old-name-left";
const GENERATOR_ENTRYPOINT = 'FROM node:22\nENTRYPOINT ["npx", "openapi-typescript"]\n';
const GEN_SERVICE = "services:\n  gen:\n    build: .\n";

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

const kindsOf = (steps: readonly { kind: string }[]) => steps.map(({ kind }) => kind);

describe("migrateProject and the docker CLI in round 21", () => {
  it.each([
    ["a run option the table does not know", "docker run --frobnicate 3 gen a.yaml -it"],
    ["a run option with a value it does not know", "docker run --cpus 2 -m 1g gen a.yaml -it"],
    ["a global option it does not know", "docker --frobnicate x run gen a.yaml -it"],
    ["a global option with a value", "docker --context ci run gen a.yaml -it"],
    ["a computed image", "docker run $(docker build -q .) a.yaml -it"],
    ["a podman run", "podman run --pull=never gen a.yaml -it"],
  ])("migrateProject gives the caller of %s a step", async (_, run) => {
    const gen = `docker build -t gen .\n${run}\n`;

    const { files, steps } = await migrated({ Dockerfile: GENERATOR_ENTRYPOINT, "gen.sh": gen });

    expect(files["gen.sh"]).toBe(gen);
    expect(kindsOf(steps)).toContain(CALLER);
  });

  it.each([
    ["a global file option", "docker compose -f compose.yaml run gen a.yaml -it"],
    ["a project name", "docker compose -p demo run gen a.yaml -it"],
    ["a profile", "docker compose --profile tools run gen a.yaml -it"],
    ["an option it does not know", "docker compose --frobnicate run gen a.yaml -it"],
    ["a run option it does not know", "docker compose run --frobnicate x gen a.yaml -it"],
    ["docker-compose", "docker-compose --project-directory . run gen a.yaml -it"],
  ])("migrateProject gives a Compose run after %s a step", async (_, run) => {
    const { steps } = await migrated({
      Dockerfile: GENERATOR_ENTRYPOINT,
      "compose.yaml": GEN_SERVICE,
      "gen.sh": `${run}\n`,
    });

    expect(kindsOf(steps)).toContain(CALLER);
  });

  it("migrateProject gives no caller step where the run replaces the entrypoint", async () => {
    const gen = "docker build -t gen .\ndocker run --entrypoint npx gen other a.yaml -it\n";

    const { steps } = await migrated({ Dockerfile: GENERATOR_ENTRYPOINT, "gen.sh": gen });

    expect(kindsOf(steps)).not.toContain(CALLER);
  });
});

describe("migrateProject and Compose extends in round 21", () => {
  it("migrateProject reads the build a service extends in the same file", async () => {
    const compose = `${GEN_SERVICE}  run:\n    extends: gen\n    command: a.yaml -it\n`;

    const { steps } = await migrated({ Dockerfile: GENERATOR_ENTRYPOINT, "compose.yaml": compose });

    expect(steps).toContainEqual({ kind: CALLER, location: "compose.yaml:6" });
  });

  it("migrateProject gives a step where a service extends one of another file", async () => {
    const compose =
      "services:\n  run:\n    extends: { file: base.yaml, service: gen }\n    command: a.yaml -it\n";

    const { steps } = await migrated({
      Dockerfile: GENERATOR_ENTRYPOINT,
      "base.yaml": GEN_SERVICE,
      "compose.yaml": compose,
    });

    expect(steps.some(({ location }) => location === "compose.yaml:4")).toBe(true);
  });
});

describe("migrateProject and runner placeholders in round 21", () => {
  it.each([
    ["concurrently -P {1}", 'concurrently -P "npm:g -- {1}" -- -it'],
    ["concurrently -P {@}", 'concurrently -P "npm:g -- {@}" -- -it'],
    ["run-s {*}", 'run-s "g -- {*}" -- -it'],
    ["npm-run-all {1}", 'npm-run-all "g -- {1}" -- -it'],
  ])("migrateProject reads the flags that %s passes to the script", async (_, gen) => {
    const scripts = { g: "npx openapi-typescript a.yaml", gen };
    const manifest = JSON.stringify({ devDependencies: DEPENDENCIES, scripts });

    const { files, steps } = await migrated({ "package.json": manifest });

    const text = files["package.json"] ?? "";
    expect(text.includes(NEW_FLAG) || kindsOf(steps).includes(CALLER)).toBe(true);
  });
});

describe("migrateProject and a folder change in a loop in round 21", () => {
  const workspace = {
    "package.json": JSON.stringify({
      devDependencies: DEPENDENCIES,
      workspaces: ["web"],
      scripts: { g: "npx openapi-typescript a.yaml" },
    }),
    "web/package.json": JSON.stringify({ name: "web", scripts: { g: "npx other a.yaml" } }),
  };

  it.each([
    ["gen.sh", "go() { cd web; }\nfor i in 1 2; do npm run g -- -it; go; done\n"],
    ["Makefile", "gen:\n\tgo() { cd web; }; for i in 1 2; do npm run g -- -it; go; done\n"],
  ])("migrateProject keeps the flags of a call before a cd function in %s", async (file, text) => {
    const { files, steps } = await migrated({ ...workspace, [file]: text });

    expect(files[file]).toContain(`-- ${OLD_FLAG}`);
    expect(kindsOf(steps)).toContain(CALLER);
  });

  // A folder round trip (`trap … EXIT`, `cd web; cd ..`) is not proven safe: it stays a step.
  it("migrateProject keeps a step for a folder round trip", async () => {
    const gen = "for i in 1 2; do cd web; cd ..; npm run g -- -it; done\n";

    const { steps } = await migrated({ ...workspace, "gen.sh": gen });

    expect(kindsOf(steps)).toContain(CALLER);
  });
});

describe("migrateProject and package commands in round 21", () => {
  it.each([
    "npm uninstall openapi-typescript",
    "npm rm openapi-typescript",
    "pnpm remove openapi-typescript",
    "yarn remove openapi-typescript",
    "bun remove openapi-typescript",
  ])("migrateProject keeps %j and gives it a step", async (command) => {
    const gen = `${command}\n`;

    const { files, steps } = await migrated({ "gen.sh": gen });

    expect(files["gen.sh"]).toBe(gen);
    expect(kindsOf(steps)).toContain("removed-package-kept");
  });

  it("migrateProject reads bun test as bun's runner, not a script", async () => {
    const scripts = { test: "npx openapi-typescript a.yaml", ci: "bun test -it" };
    const manifest = JSON.stringify({ devDependencies: DEPENDENCIES, scripts });

    const { files } = await migrated({ "package.json": manifest });

    expect(files["package.json"]).toContain('"bun test -it"');
  });
});

describe("migrateProject and files it does not read in round 21", () => {
  it.each([
    ["fly.toml", '[processes]\n  gen = "npx openapi-typescript a.yaml"\n'],
    ["railway.toml", '[deploy]\nstartCommand = "openapi-typescript a.yaml"\n'],
    ["docker-bake.hcl", 'target "gen" {\n  args = { CMD = "npx openapi-typescript" }\n}\n'],
    ["scripts/gen", "npx openapi-typescript a.yaml\n"],
    ["scripts/gen.ps1", "npx openapi-typescript a.yaml\n"],
    ["scripts/gen.cmd", "@echo off\nnpx openapi-typescript a.yaml\n"],
  ])("migrateProject gives a step for the old name in %s", async (path, text) => {
    const { steps } = await migrated({ [path]: text });

    expect(steps.some(({ kind, location }) => kind === LEFT && location?.startsWith(path))).toBe(
      true,
    );
  });

  it.each([
    ["CHANGELOG.md", "- moved from openapi-typescript\n"],
    // A text file is read for command shape since the twenty-eighth review; prose stays silent.
    ["docs/usage.txt", "openapi-typescript is used to make the types\n"],
    [".github/ISSUE_TEMPLATE/bug.yml", "body:\n  - openapi-typescript\n"],
    ["cspell.json", '{ "words": ["openapi-typescript"] }\n'],
    [".gitignore", "openapi-typescript\n"],
    ["tsconfig.json", '{ "compilerOptions": { "types": ["openapi-typescript"] } }\n'],
    ["__snapshots__/a.snap", "exports[`a`] = `openapi-typescript`;\n"],
    ["fly.toml", "# openapi-typescript was here\n"],
  ])("migrateProject gives no step for the old name in %s", async (path, text) => {
    const { steps } = await migrated({ [path]: text });

    expect(steps.filter(({ kind }) => kind === LEFT)).toEqual([]);
  });
});
