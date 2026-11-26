import { describe, expect, it } from "vitest";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import { type FileProblems, InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import {
  DOCKER_COMPOSE,
  KEPT_STEP,
  lines,
  migrated,
  SHELL_RECIPE,
  use,
} from "../support/makefile-projects.js";

/** A file the project's list leaves out (an ignored `.env`), which is on disk. */
const ON_DISK: FileProblems = { unreadable: { ".env": { kind: "io-error", code: "EACCES" } } };
/**
 * A Makefile of 18,000 assignments ran out of memory before: its memory grew with the square of
 * the file. How the work grows is checked in work-growth.test.ts.
 */
const LARGE_FILE_ASSIGNMENTS = 18_000;
/** Large inputs take seconds when the whole suite runs with coverage on a busy machine. */
const LARGE_INPUT_TIMEOUT_MS = 60_000;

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
