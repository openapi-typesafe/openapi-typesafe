import { describe, expect, it } from "vitest";
import { MAKE, makeDryRun, makeFor, migratedMakefile } from "../support/gnu-make.js";

/**
 * The cases of the twentieth review of the simplification (ADR-048, twenty-second review): the
 * same-folder proof of a script call past a `trap`, a later `cd` or a wrapper function; npm's
 * lifecycle aliases and runner strings; held generator values; GNU make's escaped `%`; the runs
 * of an image whose entrypoint runs the generator; and the old-name step, which counts a name
 * only where it is in a command position.
 */

const DEPENDENCIES = { "openapi-typescript": "^7" };
const MANIFEST = JSON.stringify({ devDependencies: DEPENDENCIES });
const OLD_NAME = "openapi-typescript";
const NEW_NAME = "openapi-typesafe";
const OLD_FLAG = "-it";
const NEW_FLAG = "--immutable";
const CALLER = "caller-arguments";
const LEFT = "old-name-left";
/** A shell `$`, so a test text can hold `${…}` without a template placeholder. */
const DOLLAR = "$";
const GENERATOR_ENTRYPOINT = 'FROM node:22\nENTRYPOINT ["npx", "openapi-typescript"]\n';

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

/** A manifest whose `g` script runs the generator, a web workspace's `g` another program. */
const workspaceProject = (gen: string) => ({
  "package.json": JSON.stringify({
    devDependencies: DEPENDENCIES,
    workspaces: ["web"],
    scripts: { g: "npx openapi-typescript a.yaml", gen },
  }),
  "web/package.json": JSON.stringify({ name: "web", scripts: { g: "npx other a.yaml" } }),
});

const workflow = (run: string) =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${run}\n`;

describe("migrateProject and script calls whose folder or target is not proven in round 20", () => {
  it.each([
    ["a DEBUG trap", "trap 'cd web' DEBUG; npm run g -- -it"],
    ["a function called after a cd", "go() { npm run g -- -it; }; cd web; go"],
    ["a cd later in a loop", "for d in 1 2; do npm run g -- -it; cd web; done"],
    ["an npm wrapper function", 'npm() { command npm --prefix web "$@"; }; npm run g -- -it'],
  ])("migrateProject keeps the caller's flags under a step past %s", async (_, gen) => {
    const { files, steps } = await migrated(workspaceProject(gen));

    expect(files["package.json"]).toContain(`-- ${OLD_FLAG}`);
    expect(steps.some(({ kind }) => kind === CALLER)).toBe(true);
  });

  it.each([
    ["npm restart", "start", "npm restart -- -it"],
    ["pnpm t", "test", "pnpm t -it"],
    ["pnpm tst", "test", "pnpm tst -it"],
    ["concurrently npm:", "g", 'concurrently "npm:g -- -it"'],
  ])("migrateProject reads the script that %s runs with its flags", async (_, name, gen) => {
    const scripts = { [name]: "npx openapi-typescript a.yaml", gen };
    const manifest = JSON.stringify({ devDependencies: DEPENDENCIES, scripts });

    const { files, steps } = await migrated({ "package.json": manifest });

    // The call is read as a call of that script: its flags are renamed with it, or get a step.
    const text = files["package.json"] ?? "";
    const isRenamed = text.includes(NEW_FLAG);
    expect(isRenamed || steps.some(({ kind }) => kind === CALLER)).toBe(true);
    expect(
      text.includes(`npx ${NEW_NAME}`) && text.includes(` ${OLD_FLAG}`) && steps.length === 0,
    ).toBe(false);
  });
});

describe("migrateProject and held generator values in round 20", () => {
  /** Whether a text mixes the generations: a renamed value beside an old flag, or the reverse. */
  const isMixed = (text: string) =>
    (text.includes(`GEN=${NEW_NAME}`) && text.includes(` ${OLD_FLAG}`)) ||
    (text.includes(`GEN=${OLD_NAME}`) && text.includes(NEW_FLAG));

  it.each([
    [
      "two uses of the value",
      "GEN=openapi-typescript\nFLAGS=-it\nnpx $GEN a.yaml $FLAGS\nnpx $GEN b.yaml -it\n",
    ],
    [
      "a function's arguments",
      'GEN=openapi-typescript\nrun() { npx $GEN "$@"; }\nFLAGS=-it\nrun a.yaml $FLAGS\n',
    ],
  ])("migrateProject never mixes the generations across %s", async (_, gen) => {
    const { files, steps } = await migrated({ "gen.sh": gen });

    expect(isMixed(files["gen.sh"] ?? "")).toBe(false);
    expect(files["gen.sh"] !== gen || steps.length > 0).toBe(true);
  });

  it("migrateProject gives a step for a value exported to the scripts it runs", async () => {
    const scripts = {
      g: "npx $GEN a.yaml",
      gen: "export GEN=openapi-typescript; npm run g -- -it",
    };
    const manifest = JSON.stringify({ devDependencies: DEPENDENCIES, scripts });

    const { files, steps } = await migrated({ "package.json": manifest });

    expect(isMixed(files["package.json"] ?? "")).toBe(false);
    expect(steps.length).toBeGreaterThan(0);
  });

  it("migrateProject keeps a pinned npx -p launch whole under the package's step", async () => {
    const scripts = { gen: "npx -p openapi-typescript@7 openapi-typescript a.yaml -it" };
    const manifest = JSON.stringify({ devDependencies: DEPENDENCIES, scripts });

    const { files, steps } = await migrated({ "package.json": manifest });

    expect(files["package.json"]).toContain(scripts.gen);
    expect(steps.map(({ kind }) => kind)).toContain("pinned-package");
  });

  it("migrateDockerfile leaves the flags of a GEN-x default alone when an ARG sets GEN", async () => {
    const dockerfile = `FROM node:22\nARG GEN=\nRUN npx ${DOLLAR}{GEN-openapi-typescript} a.yaml -it\n`;

    const { files } = await migrated({ Dockerfile: dockerfile });

    expect(files.Dockerfile).toContain(` ${OLD_FLAG}`);
  });
});

describe("migrateProject and the runs of a generator image in round 20", () => {
  it.each([
    [
      "a shared image",
      {
        "compose.yaml":
          "services:\n  b:\n    build: .\n    image: gen:latest\n  gen:\n    image: gen:latest\n    command: a.yaml -it\n",
      },
      "compose.yaml:7",
    ],
    [
      "docker compose run",
      {
        "compose.yaml": "services:\n  gen:\n    build: .\n",
        ".github/workflows/a.yml": workflow("docker compose run --rm gen a.yaml -it"),
      },
      ".github/workflows/a.yml:6",
    ],
    [
      "docker run of a built tag",
      {
        ".github/workflows/a.yml": workflow(
          "docker build -t gen . && docker run --rm gen a.yaml -it",
        ),
      },
      ".github/workflows/a.yml:6",
    ],
  ])("migrateProject gives the caller of %s a step", async (_, files, location) => {
    const { steps } = await migrated({ Dockerfile: GENERATOR_ENTRYPOINT, ...files });

    expect(steps).toContainEqual({ kind: CALLER, location });
  });

  it.each([
    ["a shell-form entrypoint", "FROM node:22\nENTRYPOINT npx openapi-typescript a.yaml\n", ""],
    ["a CMD-only image", "FROM node:22\nCMD npx openapi-typescript a.yaml\n", ""],
    [
      "another program",
      'FROM node:22\nENTRYPOINT ["npx", "other"]\nRUN npx openapi-typescript a.yaml\n',
      "",
    ],
    ["an entrypoint the service clears", GENERATOR_ENTRYPOINT, "    entrypoint: []\n"],
  ])("migrateProject gives no caller step for %s", async (_, dockerfile, entrypoint) => {
    const compose = `services:\n  gen:\n    build: .\n${entrypoint}    command: a.yaml -it\n`;

    const { steps } = await migrated({ Dockerfile: dockerfile, "compose.yaml": compose });

    expect(steps.filter(({ kind }) => kind === CALLER)).toEqual([]);
  });

  const buildArgs =
    "FROM node:22\nARG FLAGS=--alphabetize\nRUN npx openapi-typescript a.yaml $FLAGS\n";
  it.each([
    [
      "an anchored build",
      "x-build: &b\n  context: .\n  args:\n    FLAGS: -it\nservices:\n  gen:\n    build: *b\n",
      "compose.yaml:4",
    ],
    [
      "a merge key",
      "x-args: &a\n  FLAGS: -it\nservices:\n  gen:\n    build:\n      context: .\n      args:\n        <<: *a\n",
      "compose.yaml:2",
    ],
  ])(
    "migrateProject names the build argument of %s where it is written",
    async (_, compose, location) => {
      const { steps } = await migrated({ Dockerfile: buildArgs, "compose.yaml": compose });

      expect(steps).toContainEqual({ kind: "flags-in-variable", location });
    },
  );

  it("migrateProject reads the file a Compose build names as its Dockerfile", async () => {
    const compose =
      "services:\n  gen:\n    build:\n      context: .\n      dockerfile: docker/gen.df\n";

    const { files } = await migrated({ "docker/gen.df": buildArgs, "compose.yaml": compose });

    expect(files["docker/gen.df"]).toContain(`npx ${NEW_NAME}`);
  });
});

describe("migrateProject and old names left in a file in round 20", () => {
  it.each([
    ["package-lock.json", '{"packages":{"node_modules/openapi-typescript":{}}}'],
    ["CHANGELOG.md", "Moved off openapi-typescript.\n"],
    ["tsconfig.json", '{"compilerOptions":{"types":["openapi-typescript"]}}'],
    ["tools/gen.py", "# runs openapi-typescript\n"],
    ["Procfile", "# web: npx openapi-typescript a.yaml\n"],
    ["netlify.toml", '[build]\n# see https://x.dev/openapi-typescript\ncommand = "npm run g"\n'],
    ["Dockerfile", 'FROM node:22\nLABEL tool="openapi-typescript"\n'],
    ["compose.yaml", "services:\n  a:\n    image: n\n    labels: { note: openapi-typescript }\n"],
  ])("migrateProject gives no old-name step for a mention in %s", async (path, text) => {
    const { steps } = await migrated({ [path]: text });

    expect(steps.filter(({ kind }) => kind === LEFT)).toEqual([]);
  });

  it.each([
    ["Jenkinsfile", "sh 'npx openapi-typescript a.yaml'\n", "Jenkinsfile:1"],
    [
      ".devcontainer/devcontainer.json",
      '{"postCreateCommand":"npx openapi-typescript a.yaml"}',
      ".devcontainer/devcontainer.json:1",
    ],
    [
      "gen.sh",
      `IFS=, read -r -a A <<< "npx,openapi-typescript,a.yaml,-it"\n"${DOLLAR}{A[@]}"\n`,
      "gen.sh:1",
    ],
    ["gen.sh", `C="npx${DOLLAR}{SEP}openapi-typescript${DOLLAR}{SEP}a.yaml"\n$C\n`, "gen.sh:1"],
  ])("migrateProject gives an old-name step for a command in %s", async (path, text, location) => {
    const { steps } = await migrated({ [path]: text });

    expect(steps.some((step) => step.location === location)).toBe(true);
  });
});

describe.skipIf(MAKE === undefined)(
  "migrateProject and GNU make's escaped percent in round 20",
  () => {
    const recipe = "Q = $(P) a.yaml -it\nP = npx other\nt0: P = cd . && npx openapi-typescript\n";
    it.for([
      ["an escaped prerequisite", `${recipe}t0: x\\%0.o\n%\\%0.o:\n\t$(Q)\n`],
      ["a plain prerequisite", `${recipe}t0: x%0.o\n%\\%0.o:\n\t$(Q)\n`],
      ["an escaped target", `${recipe}t0: x%0.o\nx\\%0.o:\n\t$(Q)\n`],
    ] as const)(
      "migrateProject keeps %s apart as GNU make runs it",
      async ([, makefile], context) => {
        const make = makeFor(context);

        const result = await migratedMakefile({ Makefile: makefile }, {});
        const run = makeDryRun(make, { files: { Makefile: result.text }, goal: "t0" });
        const before = makeDryRun(make, { files: { Makefile: makefile }, goal: "t0" });

        const lines = run.stdout.split("\n");
        const isMixed = lines.some(
          (line) =>
            (line.includes(NEW_NAME) && line.split(" ").includes(OLD_FLAG)) ||
            (line.includes("other") && line.includes(NEW_FLAG)),
        );
        const isGenerator = before.stdout.includes(`npx ${OLD_NAME}`);
        expect(before.status).toBe(run.status);
        expect(!isMixed || result.steps.length > 0).toBe(true);
        expect(!isGenerator || result.text !== makefile || result.steps.length > 0).toBe(true);
      },
    );
  },
);
