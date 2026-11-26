import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { type FileProblems, InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const DOCKER_COMPOSE = "DC := docker compose";
const SHELL_RECIPE = lines("sh:", `\t${use("DC")} exec -it app sh`);
const KEPT_STEP = "variable-not-only-generator";
/** A file the project's list leaves out (an ignored `.env`), which is on disk. */
const ON_DISK: FileProblems = { unreadable: { ".env": { kind: "io-error", code: "EACCES" } } };
/**
 * A Makefile of 18,000 assignments ran out of memory before: its memory grew with the square of
 * the file. How the time grows is checked in makefile-growth.test.ts.
 */
const LARGE_FILE_ASSIGNMENTS = 18_000;
/** Large inputs take seconds when the whole suite runs with coverage on a busy machine. */
const LARGE_INPUT_TIMEOUT_MS = 60_000;

async function migrated(
  project: Readonly<Record<string, string>>,
  problems: FileProblems = {},
  unlisted: Readonly<Record<string, string>> = {},
) {
  const manifest = { "package.json": MANIFEST, ...project };
  const files = new InMemoryProjectFiles(manifest, [], problems, unlisted);
  const dependencies = {
    files,
    rewriter: new StubCallbackRewriter(),
    scanner: new QuotedStringScanner(),
    readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
    logger: new RecordingLogger(),
  };
  const result = await migrateProject(dependencies, { version: "1.0.0", isWrite: true });
  const stepsOf = (path: string) =>
    result.files.find((file) => file.path === path)?.manualSteps.map((step) => step.kind) ?? [];
  const steps = (path: string) =>
    result.files.find((file) => file.path === path)?.manualSteps ?? [];
  return { files: files.files, stepsOf, steps };
}

describe("migrateProject and an -include of a file that is missing", () => {
  it.each([
    ["-include", "-include .env"],
    ["sinclude", "sinclude .env"],
    ["a plain include, which stops make before any recipe", "include .env"],
    ["two missing files", "-include .env local.mk"],
    ["a wildcard call", `-include ${["$(", "wildcard .env)"].join("")}`],
    ["a wildcard call of a dotted path", `-include ${["$(", "wildcard ./.env)"].join("")}`],
    ["a wildcard call in braces", `-include ${["${", "wildcard .env}"].join("")}`],
    ["a plain include of a wildcard call", `include ${["$(", "wildcard .env)"].join("")}`],
    [
      "a wildcard call in a wildcard call",
      `-include ${["$(", "wildcard $(", "wildcard .env) local.mk)"].join("")}`,
    ],
    [
      "make's wildcard guard",
      ["ifneq (,$(", "wildcard ./.env))\n  include .env\n  export\nendif"].join(""),
    ],
  ])("migrateProject passes over %s, as make does", async (_, include) => {
    const text = lines(DOCKER_COMPOSE, include) + SHELL_RECIPE;

    const result = await migrated({ Makefile: text });

    expect(result.files.get("Makefile")).toBe(text);
    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it("migrateProject renames the generator's flags and leaves another program's", async () => {
    const generator = lines("GEN := npx openapi-typescript", "gen:", `\t${use("GEN")} a.yaml -it`);
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE + generator;

    const result = await migrated({ Makefile: text });

    expect(result.files.get("Makefile")).toBe(
      text
        .replace("openapi-typescript", "openapi-typesafe")
        .replace("a.yaml -it", "a.yaml --immutable"),
    );
    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it("migrateProject reads an -include of a missing file next to a file it reads", async () => {
    const project = {
      Makefile: lines("-include .env mk/dc.mk") + SHELL_RECIPE,
      "mk/dc.mk": lines("DC := npx openapi-typescript"),
    };

    const result = await migrated(project);

    expect(result.files.get("Makefile")).toBe(project.Makefile.replace("-it", "--immutable"));
  });

  // GNU make needs one character or more for the `%` of a pattern: `%.env` cannot make `.env`.
  it("migrateProject passes over a missing file that a pattern could make only with no stem", async () => {
    const text =
      lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE + lines("%.env:", "\ttouch $@");

    const result = await migrated({ Makefile: text });

    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it("migrateProject keeps the flags after an -include of a file on disk that it does not read", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;

    const result = await migrated({ Makefile: text }, ON_DISK);

    expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP]);
  });

  it.each([
    ["the file", lines(".env:", "\tcp .env.example .env")],
    ["a pattern", lines("%env:", "\tcp $<.example $@")],
    ["make's match-anything pattern", lines("%:", "\t@:")],
    ["a reference", lines(`${use("ENV_FILE")}:`, "\ttouch $@")],
    ["a reference before parent folders", lines(`${use("OUT")}/../../.env:`, "\ttouch $@")],
  ])(
    "migrateProject keeps the flags when a rule whose target is %s may make the file",
    async (_, rule) => {
      const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE + rule;

      const result = await migrated({ Makefile: text });

      expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP]);
    },
  );

  it.each([
    ...[".env.sh", ".env.c", ".env,v", "RCS/.env,v", "RCS/.env", "SCCS/s..env", "s..env"],
    ...[".env.y,v", "RCS/.env.sh,v"],
  ])(
    "migrateProject keeps the flags when make's built-in rules may make the file from %s",
    async (source) => {
      const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;

      const result = await migrated({ Makefile: text, [source]: "" });

      expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP]);
    },
  );

  it("migrateProject looks for the sources of make's built-in rules in make's folder", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;

    const result = await migrated({ "api/Makefile": text, "api/.env.sh": "" });

    expect(result.stepsOf("api/Makefile")).toEqual([KEPT_STEP]);
  });

  it("migrateProject passes over the file when another file of its name is no source", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;

    const result = await migrated({ Makefile: text, ".env.example": lines("DC := grep") });

    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it.each([
    ["a pattern", "-include local/*.mk"],
    ["a wildcard call of a pattern", `-include ${["$(", "wildcard local/*.mk)"].join("")}`],
  ])("migrateProject passes over %s that no file on disk matches", async (_, include) => {
    const text = lines(DOCKER_COMPOSE, include) + SHELL_RECIPE;

    const result = await migrated({ Makefile: text });

    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it.each([
    ["it cannot expand", `-include ${["$(", "wildcard $(X)/.env)"].join("")}`],
    ["that is not closed", `-include ${["$(", "wildcard .env"].join("")}`],
    [
      "that holds a closed reference but is not closed",
      `-include ${["$(", "wildcard $(D)"].join("")}`,
    ],
  ])("migrateProject keeps the flags after a wildcard call %s", async (_, include) => {
    const text = lines("D := .env", DOCKER_COMPOSE, include);

    const result = await migrated({ Makefile: text + SHELL_RECIPE });

    expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP]);
  });
});

describe("migrateProject and a wildcard call of a listed file", () => {
  it.each([
    ["a wildcard call", `-include ${["$(", "wildcard mk/gen.mk)"].join("")}`],
    [
      "a wildcard call in a wildcard call",
      `-include ${["$(", "wildcard $(", "wildcard .env) mk/gen.mk)"].join("")}`,
    ],
  ])("migrateProject reads the values of a listed file that %s names", async (_, include) => {
    const text = lines(DOCKER_COMPOSE, include) + SHELL_RECIPE;

    const result = await migrated({
      Makefile: text,
      "mk/gen.mk": lines("DC := npx openapi-typescript"),
    });

    expect(result.files.get("Makefile")).toBe(text.replace("-it", "--immutable"));
  });
});

describe("migrateProject and an included file on disk that the project does not list", () => {
  it.each([
    ["-include", "-include .env"],
    ["a plain include", "include .env"],
    ["a wildcard call", `-include ${["$(", "wildcard .env)"].join("")}`],
  ])("migrateProject reads the values of an ignored file named by %s", async (_, include) => {
    const text = lines(DOCKER_COMPOSE, include) + SHELL_RECIPE;

    const result = await migrated({ Makefile: text }, {}, { ".env": lines("X := 1") });

    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it("migrateProject keeps the flags and names an ignored file that names an old package", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;
    const unlisted = { ".env": lines("X := 1", "DC := npx openapi-typescript") };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(text);
    expect(result.steps("Makefile")).toEqual([
      expect.objectContaining({ kind: KEPT_STEP }),
      { kind: "ignored-file-names-package", location: ".env:2", word: "openapi-typescript" },
    ]);
  });

  it.each([
    ["a plain include of a pattern", "include local/*.mk"],
    ["an -include of a pattern", "-include local/*.mk"],
    ["a wildcard call of a pattern", `-include ${["$(", "wildcard local/*.mk)"].join("")}`],
  ])("migrateProject reads the values of an ignored file that %s matches", async (_, include) => {
    const text = lines("PKG := openapi-typescript", DOCKER_COMPOSE, include) + SHELL_RECIPE;
    const unlisted = { "local/gen.mk": lines(`DC := npx ${use("PKG")}`) };

    const renamed = text.replace("openapi-typescript", "openapi-typesafe");

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(renamed.replace("-it", "--immutable"));
    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it("migrateProject keeps the flags after a pattern that a pipe on disk matches", async () => {
    const text = lines(DOCKER_COMPOSE, "-include local/*.mk") + SHELL_RECIPE;

    const result = await migrated({ Makefile: text }, { special: ["local/fifo.mk"] });

    expect(result.files.get("Makefile")).toBe(text);
    expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP]);
  });

  it("migrateProject keeps the flags after an ignored file that is a pipe", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;

    const result = await migrated({ Makefile: text }, { special: [".env"] });

    expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP]);
  });

  it.each([
    ["the home folder", "-include ~/.env"],
    ["another user's home folder", "-include ~app/.env"],
  ])("migrateProject keeps the flags after an include from %s", async (_, include) => {
    const text = lines(DOCKER_COMPOSE, include) + SHELL_RECIPE;

    const result = await migrated({ Makefile: text }, {}, { "~/.env": lines("X := 1") });

    expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP]);
  });

  it.each([
    [
      "the first",
      lines("A := openapi-fetch", "B := openapi-typescript"),
      ".env:1",
      "openapi-fetch",
    ],
    [
      "the longest",
      lines("C := npx openapi-typescript-helpers"),
      ".env:1",
      "openapi-typescript-helpers",
    ],
  ])("migrateProject names %s old package an ignored file names", async (_, env, at, word) => {
    const text = lines("-include .env") + SHELL_RECIPE;

    const result = await migrated({ Makefile: text }, {}, { ".env": env });

    expect(result.steps("Makefile")).toContainEqual({
      kind: "ignored-file-names-package",
      location: at,
      word,
    });
  });

  const NODE_MODULES_FILE = "node_modules/openapi-fetch/a.js";
  const namedStep = (location: string, word: string) => ({
    kind: "ignored-file-names-package",
    location,
    word,
  });

  it.each([
    ["another package whose name starts with one", "CODEGEN := openapi-typescript-codegen"],
    ["a comment", "# See https://github.com/openapi-ts/openapi-typescript"],
    ["a comment after a value", "X := 1 # npx openapi-typescript"],
    ["a comment continued from a value", "X := 1 \\\n # openapi-typescript"],
    ["names that hold one", "X := @openapi-typescript/x openapi-typescriptx xopenapi-fetch"],
    ["a shell variable", "X := $$openapi-fetch"],
  ])("migrateProject reads the values of an ignored file that names %s", async (_, named) => {
    const text = lines(
      "GEN := npx openapi-typescript",
      "-include .env",
      "gen:",
      "\t$(GEN) a.yaml -it",
    );
    const unlisted = { ".env": lines(named, "GEN := docker compose") };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(
      text.replace("openapi-typescript", "openapi-typesafe"),
    );
    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it.each([
    ["a pinned name", "GEN := npx openapi-typescript@7", "openapi-typescript@7"],
    ["a name in a shell assignment", "GEN := X=1 npx;openapi-typescript", "openapi-typescript"],
    ["a call argument", "GEN := $(or $(T),openapi-fetch)", "openapi-fetch"],
    ["a file in node_modules", `GEN := node ${NODE_MODULES_FILE}`, NODE_MODULES_FILE],
    ["the binary's path", "GEN := $(BIN)/openapi-typescript", "/openapi-typescript"],
    ["a condition", "ifeq ($(T),openapi-fetch)", "openapi-fetch"],
    ["a word after an escaped #", "GEN := a\\#b openapi-typescript", "openapi-typescript"],
  ])("migrateProject keeps the flags after an ignored file that names %s", async (_, set, word) => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;
    const unlisted = { ".env": lines("# openapi-fetch", set) };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(text);
    expect(result.steps("Makefile")).toContainEqual(namedStep(".env:2", word));
  });

  it("migrateProject reads the body of a define in an ignored file, # and all, as make does", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;
    const unlisted = { ".env": lines("define GEN", "npx # openapi-fetch", "endef") };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(text);
    expect(result.steps("Makefile")).toContainEqual(namedStep(".env:2", "openapi-fetch"));
  });

  it("migrateProject reads a recipe line of an ignored file as the shell does, # and all", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;
    const unlisted = { ".env": lines("gen:", "\tcurl a#b openapi-typescript") };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.steps("Makefile")).toContainEqual(namedStep(".env:2", "openapi-typescript"));
  });

  it("migrateProject names an ignored file on the Makefile make runs, not on its includes", async () => {
    const project = {
      Makefile: lines(DOCKER_COMPOSE, "include gen.mk") + SHELL_RECIPE,
      "gen.mk": lines("-include .env"),
    };
    const unlisted = { ".env": lines("DC := npx openapi-typescript") };

    const result = await migrated(project, {}, unlisted);

    expect(result.stepsOf("Makefile")).toEqual([KEPT_STEP, "ignored-file-names-package"]);
    expect(result.stepsOf("gen.mk")).toEqual([]);
  });

  it("migrateProject reads the value an ignored file with a byte order mark sets first", async () => {
    const text = lines(
      "GEN := npx openapi-typescript",
      "-include .env",
      "gen:",
      "\t$(GEN) a.yaml -it",
    );
    const unlisted = { ".env": "\uFEFFGEN := docker compose\n" };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(
      text.replace("openapi-typescript", "openapi-typesafe"),
    );
    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it("migrateProject does not migrate an ignored file it reads values from", async () => {
    const text = lines("-include .env") + SHELL_RECIPE;
    const env = lines("DC := docker compose", "gen:", "\tnpx openapi-typescript a.yaml -it");

    const result = await migrated({ Makefile: text }, {}, { ".env": env });

    expect(result.files.has(".env")).toBe(false);
    expect(result.stepsOf(".env")).toEqual([]);
  });
});

describe("migrateProject and the values an unknown include may set", () => {
  const unknown = `-include ${use("X")}/y.mk`;

  it.each([
    ["before an unknown include", [DOCKER_COMPOSE, unknown], [KEPT_STEP]],
    ["after an unknown include", [unknown, DOCKER_COMPOSE], []],
    ["after an unknown include with ?=", [unknown, "DC ?= docker compose"], [KEPT_STEP]],
  ])("migrateProject reads a value set %s", async (_, written, steps) => {
    const result = await migrated({ Makefile: lines(...written) + SHELL_RECIPE });

    expect(result.stepsOf("Makefile")).toEqual(steps);
  });

  it(
    "migrateProject gives no step in a large Makefile with an -include of a missing file",
    async () => {
      const assignments = Array.from(
        { length: LARGE_FILE_ASSIGNMENTS },
        (_, index) => `B${index} = x`,
      );

      const result = await migrated({
        Makefile: lines("-include .env", ...assignments) + SHELL_RECIPE,
      });

      expect(result.stepsOf("Makefile")).toEqual([]);
    },
    LARGE_INPUT_TIMEOUT_MS,
  );
});

describe("planCalledMakefiles and missing files", () => {
  it("planCalledMakefiles gives the missing files and no unread include for them", async () => {
    const project = {
      Makefile: lines("-include .env", "include mk/a.mk"),
      "mk/a.mk": lines("-include local.mk"),
    };

    const called = await planCalledMakefiles(
      Object.keys(project),
      new InMemoryProjectFiles(project),
    );

    // `mk/a.mk` is read alone too, from its own folder, as make run there would read it.
    expect([...called.missingPaths].sort()).toEqual([".env", "local.mk", "mk/local.mk"]);
    expect([...called.unreadIncludes]).toEqual([]);
  });
});
