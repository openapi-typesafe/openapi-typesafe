import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the eighteenth review of the simplification (ADR-048, twentieth review): calls of
 * package.json scripts that run in another folder or through launchers, chains within one
 * manifest, Dockerfile build arguments, name references and IFS, a quoted make assignment with
 * blanks, and the words a runner appends where they reach nothing. Each expected result is what
 * bash, GNU make, docker build and the package managers do.
 */

const DEPENDENCIES = { "openapi-typescript": "^7" };
const MANIFEST = JSON.stringify({ devDependencies: DEPENDENCIES });

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

/** A root manifest with the given scripts, and a workspace package `web` with its own. */
const workspace = (scripts: Record<string, string>, web: Record<string, string>) => ({
  "package.json": JSON.stringify({ devDependencies: DEPENDENCIES, workspaces: ["web"], scripts }),
  "web/package.json": JSON.stringify({ name: "web", scripts: web }),
});

const GENERATOR = "npx openapi-typescript a.yaml";
const OTHER = "npx other a.yaml";
const CALLER = "caller-arguments";
const workflow = (run: string) =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          ${run}\n`;

describe("migrateProject and script calls that run in another folder in round 18", () => {
  it.each([
    "cd web && npm run g -- -it",
    "cd web; npm run g -- -it",
    "pnpm -C web g -it",
    "pnpm --dir web g -it",
    "npm --prefix=web run g -- -it",
    "yarn --cwd web g -it",
    "bun --cwd web run g -it",
  ])("migrateProject keeps the flag of %s, which another program gets", async (gen) => {
    const { files, steps } = await migrated(workspace({ g: GENERATOR, gen }, { g: OTHER }));

    expect(files["package.json"]).toContain(gen);
    expect(files["package.json"]).toContain("npx openapi-typesafe a.yaml");
    expect(steps).toEqual([]);
  });

  it.each(["(cd web && npm run g -- -it)", "pushd web && npm run g -- -it"])(
    "migrateProject gives a step for %s, whose folder it does not know",
    async (gen) => {
      const { files, steps } = await migrated(workspace({ g: GENERATOR, gen }, { g: OTHER }));

      expect(files["package.json"]).toContain(gen);
      expect(steps).toContainEqual({ kind: CALLER, location: "package.json:1" });
    },
  );

  it("migrateProject still renames a call that runs in its own folder", async () => {
    const { files } = await migrated(
      workspace({ g: GENERATOR, gen: "npm run g -- -it" }, { g: OTHER }),
    );

    expect(files["package.json"]).toContain("npm run g -- --immutable");
  });

  it("migrateProject gives a step where npm --prefix runs another package's generator", async () => {
    const { files, steps } = await migrated(
      workspace({ g: OTHER, gen: "npm --prefix web run g -- -it" }, { g: GENERATOR }),
    );

    expect(files["package.json"]).toContain("npm --prefix web run g -- -it");
    expect(steps).toContainEqual({ kind: CALLER, location: "package.json:1" });
  });
});

describe("migrateProject and script calls within one manifest in round 18", () => {
  const manifest = (scripts: Record<string, string>) =>
    JSON.stringify({ devDependencies: DEPENDENCIES, scripts });

  it.each([
    [
      "a chain of scripts",
      { g: GENERATOR, m: "npm run g --", gen: "npm run m -- -it" },
      "package.json:1",
    ],
    [
      "a script name in a variable",
      { g: GENERATOR, gen: "S=g; npm run $S -- -it" },
      "package.json:1",
    ],
    [
      "a name set for the script",
      { g: "npx $GEN a.yaml", gen: "GEN=openapi-typescript npm run g -- -it" },
      "scripts.gen",
    ],
  ])("migrateProject gives the caller of %s a step", async (_, scripts, location) => {
    const { steps } = await migrated({ "package.json": manifest(scripts) });

    expect(steps).toContainEqual({ kind: CALLER, location });
  });
});

describe("migrateProject and callers whose words go nowhere in round 18", () => {
  it.each([
    ["a comment", { a: GENERATOR, b: "npm run a -- # x" }],
    ["npm without --", { a: GENERATOR, b: "npm run a" }],
    ["an appended fi", { b: `if true; then ${GENERATOR}; fi` }],
    ["an appended brace", { b: `{ ${GENERATOR}; }` }],
  ])("migrateProject gives no step where the words reach %s", async (_, scripts) => {
    const { steps } = await migrated({
      "package.json": JSON.stringify({ devDependencies: DEPENDENCIES, scripts }),
      ".github/workflows/a.yml": workflow("npm run b -- -it"),
    });

    expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([]);
  });

  it("migrateProject gives the caller of sh -c with its words a step of its own", async () => {
    const { steps } = await migrated({
      "package.json": JSON.stringify({
        devDependencies: DEPENDENCIES,
        scripts: { a: `sh -c '${GENERATOR} "$@"' sh` },
      }),
      ".github/workflows/a.yml": workflow("npm run a -- -it"),
    });

    expect(steps).toContainEqual({ kind: CALLER, location: ".github/workflows/a.yml:7" });
  });

  it.each([
    "corepack pnpm@9.0.0 a -it",
    "npx npm@10 run a -- -it",
    "pnpm dlx npm run a -- -it",
    "npm exec -- npm run a -- -it",
    "echo -it | xargs npm run a --",
  ])("migrateProject gives a step where a launcher runs the script: %s", async (run) => {
    const { steps } = await migrated({
      "package.json": JSON.stringify({ devDependencies: DEPENDENCIES, scripts: { a: GENERATOR } }),
      ".github/workflows/a.yml": workflow(run),
    });

    expect(steps).toContainEqual({ kind: CALLER, location: ".github/workflows/a.yml:7" });
  });
});

describe("migrateProject and Dockerfile build arguments in round 18", () => {
  it("migrateProject renames an ARG default with its flags and names the build argument", async () => {
    const { files, steps } = await migrated({
      Dockerfile: "FROM node\nARG GEN=openapi-typescript\nRUN npx $GEN a.yaml -it\n",
    });

    expect(files.Dockerfile).toBe(
      "FROM node\nARG GEN=openapi-typesafe\nRUN npx $GEN a.yaml --immutable\n",
    );
    expect(steps).toContainEqual({ kind: "build-argument", location: "Dockerfile:2" });
  });

  it("migrateProject names a build argument that a changed RUN reads once", async () => {
    const { steps } = await migrated({
      Dockerfile: "ARG GEN=openapi-typescript\nFROM node\nARG GEN\nRUN npx $GEN a.yaml -it\n",
    });

    expect(steps.filter(({ kind }) => kind === "build-argument")).toEqual([
      { kind: "build-argument", location: "Dockerfile:1" },
    ]);
  });

  it("migrateProject gives no build-argument step where no ARG is read", async () => {
    const { steps } = await migrated({
      Dockerfile: "FROM node\nENV GEN=openapi-typescript\nRUN npx $GEN a.yaml -it\n",
    });

    expect(steps.filter(({ kind }) => kind === "build-argument")).toEqual([]);
  });
});

describe("migrateProject and shell values the tool cannot follow in round 18", () => {
  const FUNCTION = 'f() { npx openapi-typescript a.yaml "$@"; }\n';

  it("migrateProject gives a step where a name reference runs the function", async () => {
    const { files, steps } = await migrated({
      "gen.sh": `${FUNCTION}c=f\ndeclare -n r=c\n$r -it\n`,
    });

    expect(files["gen.sh"]).toContain("$r -it");
    expect(steps).toContainEqual({ kind: CALLER, location: "gen.sh:4" });
  });

  it("migrateProject keeps the generator where IFS splits a variable into its flags", async () => {
    const { files, steps } = await migrated({
      "gen.sh": 'IFS=,\nFL="a.yaml,-it"\nnpx openapi-typescript $FL\n',
    });

    expect(files["gen.sh"]).toContain("npx openapi-typescript $FL");
    expect(steps).toContainEqual({ kind: "old-name-in-command", location: "gen.sh:3" });
  });

  it("migrateProject gives a step where IFS splits a command name", async () => {
    const { steps } = await migrated({
      "gen.sh": 'IFS=:\nc="npx:openapi-typescript"\n$c a.yaml -it\n',
    });

    expect(steps.some(({ location }) => location === "gen.sh:3")).toBe(true);
  });
});

describe("migrateProject and make values in round 18", () => {
  const MAKEFILE = "V0 = cd . && npx openapi-typescript\nV1 = $(V0)\ngen:\n\t$(V1) a.yaml -it\n";

  it("migrateProject reads a quoted make assignment with blanks around =", async () => {
    const { files, steps } = await migrated({
      Makefile: MAKEFILE,
      ".github/workflows/a.yml": workflow("make gen 'V0 = other'"),
    });

    expect(files.Makefile).toContain("$(V1) a.yaml -it");
    expect(steps).toContainEqual({
      kind: "outside-make-value",
      location: ".github/workflows/a.yml:7",
    });
  });

  it("migrateProject renames where make runs in a folder with no Makefile", async () => {
    const { files, steps } = await migrated({
      Makefile: MAKEFILE,
      "gen.sh": "mkdir -p docs\ncd docs && make gen V0=other\n",
    });

    expect(files.Makefile).toContain("$(V1) a.yaml --immutable");
    expect(steps.filter(({ kind }) => kind === "outside-make-value")).toEqual([]);
  });
});
