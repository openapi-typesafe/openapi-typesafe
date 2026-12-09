import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, makeFor, migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the nineteenth review of the simplification (ADR-048, twenty-first review): calls
 * of package scripts that the one package-manager reader must prove to run in their manifest's
 * folder, a `-w` path from a nested workspace root, xargs into the generator, positional defaults,
 * name references, Dockerfile build arguments and Compose values, GNU make's directory strip for
 * pattern rules, and old names left in files the tool does not read. The make cases are checked
 * against GNU make: a migrated recipe never gives the renamed generator an old flag, nor another
 * program a renamed one.
 */

const DEPENDENCIES = { "openapi-typescript": "^7" };
const MANIFEST = JSON.stringify({ devDependencies: DEPENDENCIES });
const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";
const OLD_FLAG = "-it";
const NEW_FLAG = "--immutable";
const CALLER = "caller-arguments";
/** A shell `$`, so a test text can hold `${…}` without a template placeholder. */
const DOLLAR = "$";

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

const DEFAULTS_SUB = "    defaults:\n      run:\n        working-directory: sub\n";
const workflow = (run: string, defaults = "") =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n${defaults}    steps:\n      - run: |\n` +
  `          ${run.replaceAll("\n", "\n          ")}\n`;

/** Whether one line that make prints mixes the names and flags of the two generations. */
const isMixedLine = (line: string): boolean =>
  (line.includes(NEW_NAME) && line.split(" ").includes(OLD_FLAG)) ||
  (line.includes("other") && line.includes(NEW_FLAG));

describe("migrateProject and npm -w from a nested workspace root in round 19", () => {
  const nested = (workflowText: string) => ({
    "package.json": JSON.stringify({ devDependencies: DEPENDENCIES, scripts: {} }),
    "p/a/package.json": JSON.stringify({ name: "ra", scripts: { g: "npx other a.yaml" } }),
    "sub/package.json": JSON.stringify({ devDependencies: DEPENDENCIES, workspaces: ["p/*"] }),
    "sub/p/a/package.json": JSON.stringify({
      name: "sa",
      scripts: { g: "npx openapi-typescript a.yaml" },
    }),
    ".github/workflows/a.yml": workflowText,
  });

  it.each([
    ["a default working directory", workflow("npm run g -w p/a -- -it", DEFAULTS_SUB)],
    ["a cd before it", workflow("cd sub\nnpm run g -w p/a -- -it")],
  ])(
    "migrateProject gives a step where -w names a package of the nested root (%s)",
    async (_, text) => {
      const { files, steps } = await migrated(nested(text));

      expect(files[".github/workflows/a.yml"]).toContain("-- -it");
      expect(steps.some(({ kind }) => kind === CALLER)).toBe(true);
    },
  );
});

describe("migrateProject and shell readers in round 19", () => {
  it("migrateProject gives a step for words xargs feeds the generator", async () => {
    const gen = "echo -it | xargs npx openapi-typescript a.yaml\n";

    const { steps } = await migrated({ "gen.sh": gen });

    expect(steps).toContainEqual({ kind: CALLER, location: "gen.sh:1" });
  });

  it.each([
    ["a positional default", `f() { npx openapi-typescript a.yaml "${DOLLAR}{1:--it}"; }\nf\n`],
    ["a name reference set later", "declare -n r\nr=F\nF=-it\nnpx openapi-typescript a.yaml $r\n"],
    ["a split command name", 'IFS=,\nC="npx,openapi-typescript,a.yaml,-it"\n$C\n'],
  ])("migrateProject never renames apart from its flags: %s", async (_, gen) => {
    const { files, steps } = await migrated({ "gen.sh": gen });

    const isRenamed = files["gen.sh"]?.includes(NEW_NAME) === true;
    expect(isRenamed && files["gen.sh"]?.includes(OLD_FLAG) === true).toBe(false);
    expect(isRenamed || steps.length > 0).toBe(true);
  });

  it("migrateProject never renames apart from its flags with IFS set in a sourced file", async () => {
    const gen = '. ./ifs.sh\nFL="a.yaml,-it"\nnpx openapi-typescript $FL\n';

    const { files, steps } = await migrated({ "gen.sh": gen, "ifs.sh": "IFS=,\n" });

    const isRenamed = files["gen.sh"]?.includes(NEW_NAME) === true;
    expect(isRenamed && files["gen.sh"]?.includes(OLD_FLAG) === true).toBe(false);
    expect(isRenamed || steps.length > 0).toBe(true);
  });

  it("migrateProject gives a step where a set before npm run names the generator", async () => {
    const manifest = JSON.stringify({
      devDependencies: DEPENDENCIES,
      scripts: { g: "npx $GEN a.yaml -it" },
    });
    const text = workflow("GEN=openapi-typescript npm run g");

    const { files, steps } = await migrated({
      "package.json": manifest,
      ".github/workflows/a.yml": text,
    });

    expect(files[".github/workflows/a.yml"]).toBe(text);
    expect(steps).toContainEqual({
      kind: "old-name-in-command",
      location: ".github/workflows/a.yml:7",
    });
  });

  it('migrateProject reads "$@" of a package script outside a function as empty', async () => {
    const manifest = JSON.stringify({
      devDependencies: DEPENDENCIES,
      scripts: { a: "npx openapi-typescript a.yaml", b: 'if true; then npm run a -- "$@"; fi' },
    });

    const { steps } = await migrated({ "package.json": manifest });

    expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([]);
  });
});

describe("migrateProject and Dockerfile values in round 19", () => {
  it("migrateProject keeps a program variable whose command keeps old flags", async () => {
    const dockerfile =
      "FROM node\nARG FLAGS=-it\nARG GEN=openapi-typescript\nRUN npx $GEN a.yaml $FLAGS\n";

    const { files, steps } = await migrated({ Dockerfile: dockerfile });

    expect(files.Dockerfile).toBe(dockerfile);
    expect(steps.map(({ kind }) => kind)).toContain("old-name-in-command");
  });

  it("migrateProject reads a default of an ARG with no value as the generator", async () => {
    const dockerfile = `FROM node\nARG GEN\nRUN npx ${DOLLAR}{GEN:-openapi-typescript} a.yaml -it\n`;

    const { files, steps } = await migrated({ Dockerfile: dockerfile });

    expect(files.Dockerfile).toContain(`${DOLLAR}{GEN:-openapi-typesafe} a.yaml --immutable`);
    expect(steps).toContainEqual({ kind: "build-argument", location: "Dockerfile:3" });
  });

  it.each([
    ["a map", "      args:\n        FLAGS: -it\n"],
    ["a list", "      args:\n        - FLAGS=-it\n"],
  ])("migrateProject gives a step for old flags in Compose build.args as %s", async (_, args) => {
    const compose = `services:\n  g:\n    build:\n      context: .\n${args}`;
    const dockerfile = "FROM node\nARG FLAGS\nRUN npx openapi-typescript a.yaml $FLAGS\n";

    const { files, steps } = await migrated({ Dockerfile: dockerfile, "compose.yaml": compose });

    expect(files["compose.yaml"]).toBe(compose);
    expect(steps).toContainEqual({ kind: "flags-in-variable", location: "compose.yaml:6" });
  });

  it("migrateProject gives a step for old flags a Compose command passes to an ENTRYPOINT", async () => {
    const compose = 'services:\n  g:\n    build: .\n    command: ["-it"]\n';
    const dockerfile = 'FROM node\nENTRYPOINT ["npx", "openapi-typescript", "a.yaml"]\n';

    const { steps } = await migrated({ Dockerfile: dockerfile, "compose.yaml": compose });

    expect(steps).toContainEqual({ kind: CALLER, location: "compose.yaml:4" });
  });
});

describe("migrateProject and old names in files the tool does not read in round 19", () => {
  it.each([
    ["bin/gen", "#!/bin/sh\nnpx openapi-typescript a.yaml\n", "bin/gen:2"],
    [
      ".vscode/tasks.json",
      '{"tasks":[{"command":"npx openapi-typescript a.yaml"}]}',
      ".vscode/tasks.json:1",
    ],
    ["netlify.toml", '[build]\ncommand = "npx openapi-typescript a.yaml"\n', "netlify.toml:2"],
  ])("migrateProject gives a step for %s", async (path, text, location) => {
    const { files, steps } = await migrated({ [path]: text });

    expect(files[path]).toBe(text);
    expect(steps).toContainEqual({ kind: "old-name-left", location });
  });

  it("migrateProject gives no step for a name that only starts with the old one", async () => {
    const { steps } = await migrated({ "notes.txt": "openapi-typescript-helpers\n" });

    expect(steps).toEqual([]);
  });
});

describe.skipIf(MAKE === undefined)("migrateProject and GNU make pattern rules in round 19", () => {
  const recipe = "Q = $(P) a.yaml -it\n";
  it.for([
    [
      "mk-dir-strip",
      "t",
      `${recipe}P = npx other\nt: P = cd . && npx ${OLD_NAME}\nt: d/xa.o\nx%.o:\n\t$(Q)\n`,
    ],
    [
      "mk-dir-strip-rev",
      "t",
      `${recipe}P = cd . && npx ${OLD_NAME}\nt: P = npx other\nt: d/xa.o\nx%.o:\n\t$(Q)\n`,
    ],
    [
      "mk-pattern-var-dir",
      "all",
      `${recipe}P = npx other\nx%.o: P = cd . && npx ${OLD_NAME}\nall: d/xa.o\n%.o:\n\t$(Q)\n`,
    ],
    [
      "mk-pattern-target-specific-dir",
      "all",
      `${recipe}P = npx other\nd/%.o: P = cd . && npx ${OLD_NAME}\nall: d/x.o e/x.o\n%.o:\n\t$(Q)\n`,
    ],
    [
      "mk-escaped-percent",
      "t",
      `${recipe}P = npx other\nt: P = cd . && npx ${OLD_NAME}\nt: a%b\na\\%b:\n\t$(Q)\n`,
    ],
  ] as const)(
    "migrateProject keeps %s apart as GNU make runs it",
    async ([, goal, makefile], context) => {
      const make = makeFor(context);

      const result = await migratedMakefile({ Makefile: makefile }, {});
      const run = makeDryRun(make, { files: { Makefile: result.text }, goal });
      const before = makeDryRun(make, { files: { Makefile: makefile }, goal });

      // A mixed line is never silent: the user gets a step for it.
      const isMixed = run.stdout.split("\n").some(isMixedLine);
      const isGenerator = before.stdout.includes(`npx ${OLD_NAME}`);
      const isHandled = result.text !== makefile || result.steps.length > 0;
      expect(run.status).toBe(0);
      expect(!isMixed || result.steps.length > 0).toBe(true);
      expect(!isGenerator || isHandled).toBe(true);
    },
  );
});
