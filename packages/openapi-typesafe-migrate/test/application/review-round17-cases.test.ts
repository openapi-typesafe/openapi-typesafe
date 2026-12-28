import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the seventeenth review of the simplification (ADR-048, nineteenth review): make
 * names set from a sourced file, by `MAKEFLAGS += -e`, from a Compose list, a Dockerfile heredoc
 * and a Taskfile; a pattern rule's target values; callers through `${!c}`, an unknown IFS and
 * launchers; scripts whose appended words go elsewhere; and same-manifest callers renamed with
 * their script. Each expected result is what bash, GNU make and the package managers do.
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

const MAKEFILE = "V0 = cd . && npx openapi-typescript\nV1 = $(V0)\ngen:\n\t$(V1) a.yaml -it\n";
const workflow = (run: string, env = "") =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n${env}    steps:\n      - run: |\n          ${run}\n`;
const OUTSIDE = "outside-make-value";

describe("migrateProject and make values set outside in round 17", () => {
  it("migrateProject gives a step where a sourced file exports MAKEFLAGS", async () => {
    const { files, steps } = await migrated({
      Makefile: MAKEFILE,
      "scripts/env.sh": "export MAKEFLAGS=V0=other\n",
      "scripts/b.sh": ". ./env.sh\nmake -C .. gen\n",
    });

    expect(files.Makefile).toContain("$(V1) a.yaml -it");
    expect(steps).toContainEqual({ kind: "variable-not-only-generator", location: "Makefile:4" });
  });

  it("migrateProject gives a step where MAKEFLAGS += -e lets the job's env win", async () => {
    const env = "    env:\n      V0: other\n";
    const { files, steps } = await migrated({
      Makefile: `MAKEFLAGS += -e\n${MAKEFILE}`,
      ".github/workflows/a.yml": workflow("make gen", env),
    });

    expect(files.Makefile).toContain("$(V1) a.yaml -it");
    expect(steps).toContainEqual({ kind: "variable-not-only-generator", location: "Makefile:5" });
  });

  it.each([
    [
      "a Compose list",
      "compose.yaml",
      'services:\n  a:\n    image: node\n    command: ["make", "gen", "V0=other"]\n',
      "compose.yaml:4",
    ],
    [
      "a Dockerfile heredoc",
      "Dockerfile",
      "FROM node\nRUN <<EOF\nmake gen V0=other\nEOF\n",
      "Dockerfile:3",
    ],
    [
      "a Taskfile",
      "Taskfile.yml",
      "version: '3'\ntasks:\n  gen:\n    cmds:\n      - make gen V0=other\n",
      "Taskfile.yml:5",
    ],
  ])("migrateProject gives a step where %s sets a name of make", async (_, path, text, at) => {
    const { files, steps } = await migrated({ Makefile: MAKEFILE, [path]: text });

    expect(files.Makefile).toContain("$(V1) a.yaml -it");
    expect(steps).toContainEqual({ kind: OUTSIDE, location: at });
  });

  it("migrateProject renames where make -C runs another folder's Makefile", async () => {
    const { files, steps } = await migrated({
      Makefile: MAKEFILE,
      "web/Makefile": "gen:\n\techo hi\n",
      ".github/workflows/a.yml": workflow("make -C web gen V0=other"),
    });

    expect(files.Makefile).toContain("$(V1) a.yaml --immutable");
    expect(steps).toEqual([]);
  });

  it("migrateProject keeps -it a pattern rule gets from the target that needs it", async () => {
    const makefile =
      "Q = $(P) a.yaml -it\nP = cd . && npx openapi-typescript\n" +
      "top: P = npx other\ntop: x.gen\n%.gen:\n\t$(Q)\n";

    const { files, steps } = await migrated({ Makefile: makefile });

    expect(files.Makefile).toContain("a.yaml -it");
    expect(steps.some(({ location }) => location === "Makefile:6")).toBe(true);
  });
});

const GENERATOR = 'f() { npx openapi-typescript a.yaml "$@"; }\n';

describe("migrateProject and shell callers in round 17", () => {
  it("migrateProject renames the -it of a call through an indirect name", async () => {
    const { files, steps } = await migrated({ "gen.sh": `${GENERATOR}n=f\nc=n\n\${!c} -it\n` });

    expect(files["gen.sh"]).toContain(`\${!c} --immutable\n`);
    expect(steps).toEqual([]);
  });

  it("migrateProject gives a step where IFS splits an unquoted $@", async () => {
    const text = 'f() { npx openapi-typescript a.yaml $@; }\nIFS=,\nf "-it,--alphabetize"\n';

    const { files, steps } = await migrated({ "gen.sh": text });

    expect(files["gen.sh"]).toContain('f "-it,--alphabetize"');
    expect(steps).toContainEqual({ kind: "caller-arguments", location: "gen.sh:3" });
  });
});

const scripts = (a: string, more: Record<string, string> = {}) =>
  JSON.stringify({ ...DEPENDENCIES, scripts: { a, ...more } });
const GENERATOR_SCRIPT = "npx openapi-typescript a.yaml -o b.ts";

describe("migrateProject and package script callers in round 17", () => {
  it.each([["corepack pnpm a -it"], ["npx npm run a -- -it"]])(
    "migrateProject gives a step where %s passes -it",
    async (run) => {
      const { steps } = await migrated({
        "package.json": scripts(GENERATOR_SCRIPT),
        ".github/workflows/a.yml": workflow(run),
      });

      expect(steps).toContainEqual({
        kind: "caller-arguments",
        location: ".github/workflows/a.yml:7",
      });
    },
  );

  it.each([
    ["a comment", `${GENERATOR_SCRIPT} # gen`],
    ["a command after &&", `${GENERATOR_SCRIPT} && echo ok`],
    ["a pipe", `${GENERATOR_SCRIPT} | cat`],
  ])("migrateProject gives no step where %s gets the words", async (_, a) => {
    const { steps } = await migrated({
      "package.json": scripts(a),
      ".github/workflows/a.yml": workflow("npm run a -- -it"),
    });

    expect(steps).toEqual([]);
  });

  it("migrateProject gives no step where cd leads to a script of another program", async () => {
    const { steps } = await migrated({
      "web/package.json": JSON.stringify({ ...DEPENDENCIES, scripts: { a: "npx other" } }),
      ".github/workflows/a.yml": workflow("cd web\n          npm run a -- -it"),
    });

    expect(steps).toEqual([]);
  });

  it("migrateProject renames the -it a script of the same manifest passes on", async () => {
    const { files, steps } = await migrated({
      "package.json": scripts(GENERATOR_SCRIPT, { b: "npm run a -- -it" }),
    });

    expect(files["package.json"]).toContain('"b":"npm run a -- --immutable"');
    expect(steps).toEqual([]);
  });

  it("migrateProject gives a step where the passed flag is not literal", async () => {
    const { files, steps } = await migrated({
      "package.json": scripts(GENERATOR_SCRIPT, { b: "npm run a -- -it $X" }),
    });

    expect(files["package.json"]).toContain('"b":"npm run a -- -it $X"');
    expect(steps).toContainEqual({ kind: "caller-arguments", location: "package.json:1" });
  });
});
