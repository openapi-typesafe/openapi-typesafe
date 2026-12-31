import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the sixteenth review of the simplification (ADR-048, eighteenth review): callers
 * through `set --`, a variable and an unquoted `$@`; make command-line names set from CI, from
 * `$ARGS`, from MAKEFLAGS and through a package script; package-manager words passed to a script
 * that runs the generator; values the shell reads as words; and make values read through `if`,
 * `or`, `strip`, `call` and `value`. Each expected result is what bash and GNU make do.
 */

const DEPENDENCIES = { devDependencies: { "openapi-typescript": "^7" } };
const MANIFEST = JSON.stringify(DEPENDENCIES);

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

const GENERATOR_FUNCTION = 'f() { npx openapi-typescript a.yaml "$@"; }\n';

describe("migrateProject and the callers of round 16", () => {
  it("migrateProject gives a step for the -it a forwarder sets with set --", async () => {
    const text = `${GENERATOR_FUNCTION}h() { set -- -it; f "$@"; }\nh --alphabetize\n`;

    const { files, steps } = await migrated({ "gen.sh": text });

    expect(files["gen.sh"]).toContain("h() { set -- -it;");
    expect(steps).toContainEqual({ kind: "caller-arguments", location: "gen.sh:2" });
  });

  it("migrateProject renames the -it of a call through a variable that names the function", async () => {
    const text = `${GENERATOR_FUNCTION}f --alphabetize\nc=f\n$c -it\n`;

    const { files, steps } = await migrated({ "gen.sh": text });

    expect(files["gen.sh"]).toContain("$c --immutable\n");
    expect(steps).toEqual([]);
  });

  it("migrateProject gives a step for -it inside one word an unquoted $@ splits", async () => {
    const text = 'f() { npx openapi-typescript a.yaml $@; }\nf "-it --alphabetize"\n';

    const { files, steps } = await migrated({ "gen.sh": text });

    expect(files["gen.sh"]).toContain('f "-it --alphabetize"');
    expect(steps).toContainEqual({ kind: "caller-arguments", location: "gen.sh:2" });
  });
});

const MAKEFILE = "V0 = cd . && npx openapi-typescript\nV1 = $(V0)\ngen:\n\t$(V1) a.yaml -it\n";
const workflow = (run: string) =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          ${run}\n`;

describe("migrateProject and make command lines in round 16", () => {
  it.each([
    ["a name from $ARGS", "make gen $ARGS"],
    ["a MAKEFLAGS assignment", "MAKEFLAGS=V0=other make gen"],
    ["a package script's words after --", "npm run gen -- V0=other"],
  ])("migrateProject keeps -it where %s may set the value", async (_, run) => {
    const { files, steps } = await migrated({
      Makefile: MAKEFILE,
      ".github/workflows/a.yml": workflow(run),
      "package.json": JSON.stringify({ ...DEPENDENCIES, scripts: { gen: "make gen" } }),
    });

    expect(files.Makefile).toContain("$(V1) a.yaml -it");
    expect(steps).toContainEqual({ kind: "variable-not-only-generator", location: "Makefile:4" });
  });

  // `npm run gen` alone gives make the file's value, which the CI call's words replace.
  it("migrateProject gives a step at a script whose callers pass it make's names", async () => {
    const { steps } = await migrated({
      Makefile: MAKEFILE,
      ".github/workflows/a.yml": workflow("npm run gen -- V0=other"),
      "package.json": JSON.stringify({ ...DEPENDENCIES, scripts: { gen: "make gen" } }),
    });

    expect(steps).toContainEqual({ kind: "caller-arguments", location: "scripts.gen" });
  });

  it("migrateProject gives no step at a make script whose callers pass no names", async () => {
    const { steps } = await migrated({
      Makefile: MAKEFILE,
      ".github/workflows/a.yml": workflow("npm run gen -- -k"),
      "package.json": JSON.stringify({ ...DEPENDENCIES, scripts: { gen: "make gen" } }),
    });

    expect(steps).not.toContainEqual({ kind: "caller-arguments", location: "scripts.gen" });
  });

  it("migrateProject keeps -it where a quoted GitLab item sets the value", async () => {
    const gitlab = "job:\n  script:\n    - \"make gen V0='npx other'\"\n";

    const { files } = await migrated({ Makefile: MAKEFILE, ".gitlab-ci.yml": gitlab });

    expect(files.Makefile).toContain("$(V1) a.yaml -it");
  });

  it("migrateProject renames -it where the command line sets another name", async () => {
    const { files, steps } = await migrated({
      Makefile: MAKEFILE,
      ".github/workflows/a.yml": workflow("make gen W=other"),
    });

    expect(files.Makefile).toContain("$(V1) a.yaml --immutable");
    expect(steps).toEqual([]);
  });
});

describe("migrateProject and package scripts in round 16", () => {
  const SCRIPT = 'npx openapi-typescript a.yaml "$@"\n';
  const manifest = (scripts: Record<string, string>) =>
    JSON.stringify({ ...DEPENDENCIES, scripts });

  it.each([
    ["npm after --", "npm run a -- -it"],
    ["pnpm after the script", "pnpm a -it"],
    ["yarn after the script", "yarn a -it"],
  ])("migrateProject gives a step at a CI call that passes -it with %s", async (_, run) => {
    const { steps } = await migrated({
      "gen.sh": SCRIPT,
      "package.json": manifest({ a: "sh gen.sh" }),
      ".github/workflows/a.yml": workflow(run),
    });

    expect(steps).toContainEqual({
      kind: "caller-arguments",
      location: ".github/workflows/a.yml:7",
    });
  });

  it("migrateProject gives a step at a Makefile call that passes -it to a generator script", async () => {
    const { steps } = await migrated({
      "package.json": manifest({ a: "openapi-typescript a.yaml" }),
      Makefile: "gen:\n\tnpm run a -- -it\n",
    });

    expect(steps).toContainEqual({ kind: "caller-arguments", location: "Makefile:2" });
  });

  // Round 17: a caller in the same manifest changes with the script (ADR-048, nineteenth review).
  it("migrateProject renames the -it a script passes to another script", async () => {
    const { files, steps } = await migrated({
      "package.json": manifest({ a: "openapi-typescript a.yaml", b: "npm run a -- -it" }),
    });

    expect(files["package.json"]).toContain('"b":"npm run a -- --immutable"');
    expect(steps).toEqual([]);
  });

  it("migrateProject gives no step where npm passes no words to the script", async () => {
    const { steps } = await migrated({
      "package.json": manifest({ a: "openapi-typescript a.yaml" }),
      ".github/workflows/a.yml": workflow("npm run a -it"),
    });

    expect(steps.filter(({ kind }) => kind === "caller-arguments")).toEqual([]);
  });
});

describe("migrateProject and values the shell splits in round 16", () => {
  it.each([
    ["eval", 'CMD="cd . && npx openapi-typescript"\neval "$CMD a.yaml -it"\n'],
    ["sh -c", 'CMD="cd . && npx openapi-typescript"\nsh -c "$CMD a.yaml -it"\n'],
  ])("migrateProject renames a generator a value runs through %s", async (_, text) => {
    const { files, steps } = await migrated({ "gen.sh": text });

    expect(files["gen.sh"]).toContain("openapi-typesafe");
    expect(files["gen.sh"]).toContain("--immutable");
    expect(steps).toEqual([]);
  });

  it("migrateProject reads a value with ; as words of echo, not two commands", async () => {
    const text = 'CMD="echo; npx openapi-typescript"\n$CMD a.yaml -it\n';

    const { files, steps } = await migrated({ "gen.sh": text });

    expect(files["gen.sh"]).toBe(text);
    expect(steps.map(({ kind }) => kind)).toEqual(["old-name-left"]);
  });

  it("migrateProject reads a recipe's shell variable as the words the shell splits", async () => {
    const makefile = 'gen:\n\tCMD="cd . && npx openapi-typescript"; $$CMD a.yaml -it\n';

    const { files, steps } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toBe(makefile);
    expect(steps.map(({ kind }) => kind)).toEqual(["old-name-left"]);
  });
});

const recipe = (value: string, use = "npx openapi-typescript a.yaml $(F)") =>
  `F = ${value}\ngen:\n\t${use}\n`;

describe("migrateProject and make values in round 16", () => {
  it.each([
    ["an if make decides", "$(if x,npx openapi-typescript,npx other)"],
    ["an if with a blank condition", "$(if  ,npx other,npx openapi-typescript)"],
    ["an or with a blank first argument", "$(or  ,npx openapi-typescript)"],
    ["an if with a $$ condition", "$(if $$X,npx openapi-typescript,npx other)"],
    ["a strip", "$(strip  npx   openapi-typescript )"],
  ])("migrateProject renames the program and -it of %s", async (_, value) => {
    const { files, steps } = await migrated({ Makefile: recipe(value, "$(F) a.yaml -it") });

    expect(files.Makefile).toContain("openapi-typesafe");
    expect(files.Makefile).toContain("$(F) a.yaml --immutable");
    expect(steps).toEqual([]);
  });

  it.each([
    ["a call", "-$(1)", "$(call f,it)"],
    ["a whole call", "$(1)", "$(call f,-it)"],
    ["a value", "-it", "$(value f)"],
  ])("migrateProject names -it that %s gives", async (_, template, value) => {
    const makefile = `f = ${template}\n${recipe(value)}`;

    const { files, steps } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toBe(makefile);
    expect(steps).toContainEqual({ kind: "old-name-in-command", location: "Makefile:4" });
  });

  it.each([
    ["nested ifs", "$(if $(A),$(if $(B),-it,--alphabetize),$(if $(C),-it,))"],
    ["text glued to an if", "-$(if $(X),it,x)"],
    ["a strip glued to its text", "-$(strip $(if $(X),it, x))"],
  ])("migrateProject names -it that %s may give", async (_, value) => {
    const { files } = await migrated({ Makefile: recipe(value) });

    expect(files.Makefile).toBe(recipe(value));
  });

  it("migrateProject names -it an if in a recipe may give", async () => {
    const makefile = "gen:\n\tnpx openapi-typescript a.yaml $(if $(X),-it,--alphabetize)\n";

    const { files, steps } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toBe(makefile);
    expect(steps).toContainEqual({ kind: "old-name-in-command", location: "Makefile:2" });
  });

  it("migrateProject renames -it next to a value whose words are a choice", async () => {
    // Plain paths after the spec, which the argv rule allows (stage c).
    const makefile = recipe("$(if $(X),a.ts,b.ts)", "npx openapi-typescript a.yaml -it $(F)");

    const { files, steps } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toContain("npx openapi-typesafe a.yaml --immutable $(F)");
    expect(steps).toEqual([{ kind: "extra-schema", location: "Makefile:3" }]);
  });
});
