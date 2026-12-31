import { describe, expect, it } from "vitest";
import {
  DOCKER_COMPOSE,
  KEPT_STEP,
  lines,
  migrated,
  SHELL_RECIPE,
  use,
} from "../support/makefile-projects.js";

/**
 * A file that a Makefile includes and the project does not list (git ignores it) is on disk: the
 * tool reads its values unless it names an old package (ignored-sources.ts).
 */

/** The text `${name}` of a braced reference. */
const braced = (name: string): string => ["${", name, "}"].join("");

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
    // The recipe passes the generator `exec` and `app`: one schema too many.
    expect(result.stepsOf("Makefile")).toEqual(["extra-schema"]);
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
    ["a shell variable", "X := $openapi-fetch"],
    // Make runs nothing of a condition, and a listed Makefile reports nothing there either.
    ["a condition", "ifeq ($(T),openapi-fetch)\nendif"],
    // Make keeps the # of a define, but the shell reads the rest of the line as a comment.
    ["a comment in a define", "define X\nnpx # openapi-fetch\nendef"],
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
    ["the binary's path", "GEN := $(BIN)/openapi-typescript", "$(BIN)/openapi-typescript"],
    ["a word after an escaped #", "GEN := a\\#b openapi-typescript", "openapi-typescript"],
    // Make joins a continued line first, so the backslash is not part of the name.
    [
      "a name before a continued line",
      "GEN := npx openapi-typescript\\\n  --redocly r.yaml",
      "openapi-typescript",
    ],
    [
      "a name before a make reference",
      "GEN := npx openapi-typescript$(V)",
      "openapi-typescript$(V)",
    ],
    ["a path from a shell variable", "GEN := $$X/openapi-typescript", "$$X/openapi-typescript"],
    ["a path from a make reference", "GEN := $(X)/openapi-typescript", "$(X)/openapi-typescript"],
    [
      "a path from a braced variable",
      `GEN := $${braced("X")}/openapi-typescript`,
      `$${braced("X")}/openapi-typescript`,
    ],
    [
      "a node_modules path from a shell variable",
      "GEN := $$PWD/node_modules/.bin/openapi-typescript",
      // The tool would rename the name in a listed file, so the step names what it renames.
      "openapi-typescript",
    ],
    [
      "a link to the binary",
      "LINK := ln -s $$X/openapi-typescript bin/gen",
      "$$X/openapi-typescript",
    ],
    ["a watched binary", "GEN := watchexec -- $$X/openapi-typescript", "$$X/openapi-typescript"],
    [
      "a name before a braced reference",
      `GEN := openapi-typescript${braced("V")} a`,
      `openapi-typescript${braced("V")}`,
    ],
  ])("migrateProject keeps the flags after an ignored file that names %s", async (_, set, word) => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;
    const unlisted = { ".env": lines("# openapi-fetch", set) };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(text);
    expect(result.steps("Makefile")).toContainEqual(namedStep(".env:2", word));
  });

  it("migrateProject reads the body of a define in an ignored file as a command line", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;
    const unlisted = { ".env": lines("define GEN", "npx -y openapi-fetch", "endef") };

    const result = await migrated({ Makefile: text }, {}, unlisted);

    expect(result.files.get("Makefile")).toBe(text);
    expect(result.steps("Makefile")).toContainEqual(namedStep(".env:2", "openapi-fetch"));
  });

  it("migrateProject reads a recipe line of an ignored file as the shell does, # and all", async () => {
    const text = lines(DOCKER_COMPOSE, "-include .env") + SHELL_RECIPE;
    const unlisted = { ".env": lines("gen:", "\ttool a#b openapi-typescript") };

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
