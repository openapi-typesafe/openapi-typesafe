import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * Projects whose Makefiles and Dockerfiles run no old package must come out unchanged and with
 * no manual step. Earlier versions reported `-it` after `$(DC)` when a missing `-include .env`
 * came before it, and renamed text after a continued directive word: each fix was tested on
 * the written case only. This corpus mixes the forms in a seeded random order, so a new rule
 * that reads one of them wrongly shows up here.
 */
const SEED = 19;
const PROJECT_COUNT = 80;
const MIN_FRAGMENTS = 3;
const MAX_EXTRA_FRAGMENTS = 6;

const lines = (...parts: readonly string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
/** The files the quiet Makefiles may include, which the project has. */
const INCLUDED = {
  "mk/common.mk": lines("DC ?= docker compose", "OPTS := --rm"),
  "mk/tools.mk": lines("LINT := npx eslint", "FORMAT := npx prettier --write ."),
};

/** A file on disk that the project does not list, as `.gitignore` leaves it out. */
const UNLISTED = { ".env.local": lines("APP_PORT := 3000", "COMPOSE_PROFILES := dev") };

/**
 * Makefile lines that set no old package, in forms make reads in different ways. An include
 * the tool cannot know (a pattern, which may match an ignored file, or a path outside the
 * project) may set any variable, so it is reported by design and is not in this list.
 */
const MAKE_FRAGMENTS: readonly string[] = [
  "-include .env",
  "include .env",
  "-include .env.local",
  "-include $(wildcard .env)",
  "sinclude $(wildcard ./.env.local)",
  "ifneq (,$(wildcard ./.env))\n  include .env\n  export\nendif",
  "ifneq (,$(wildcard ./.env.local))\n  include .env.local\nendif",
  "sinclude local.mk",
  "-include\\\n  .env.local",
  "-include\\\n.env",
  "include mk/common.mk",
  "include\\\n  mk/tools.mk",
  lines("ifeq ($(CI),1)", "OPTS += --no-tty", "else", "OPTS += -it", "endif").trimEnd(),
  lines("define RUN", `${use("DC")} run ${use("OPTS")} app`, "endef").trimEnd(),
  "$(eval STAMP := 1)",
  "override\\\nVERBOSE := 1",
  "export\\\nDC",
  "unexport\\\nSTAMP",
  "SHELL := /bin/bash",
  ".PHONY: sh test lint",
];

/** Recipes that run other programs with flags the generator also had. */
const RECIPES = lines(
  "sh:",
  `\t${use("DC")} exec -it app sh`,
  "test:",
  "\tdocker run -it --rm node:22 npm test",
  "lint:",
  `\t${use("LINT")} . && ${use("FORMAT")}`,
  "run:",
  `\t${use("RUN")} -it sh`,
);

/** Dockerfile lines that run no old package, with triggers that a child image runs. */
const DOCKER_FRAGMENTS: readonly string[] = [
  "ONBUILD RUN npm ci",
  "ONBUILD COPY . .",
  'ONBUILD RUN ["npx", "prettier", "--check", "."]',
  "ONBUILD ENTRYPOINT npx eslint -it",
  "RUN npx tsc -p .",
  'ENTRYPOINT ["node", "server.js"]',
  "CMD npm start",
];

/** A seeded generator (mulberry32), so every run builds the same corpus. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Some of `fragments` in a random order. */
function picked(fragments: readonly string[], random: () => number): string[] {
  const count = MIN_FRAGMENTS + Math.floor(random() * MAX_EXTRA_FRAGMENTS);
  return Array.from(
    { length: count },
    () => fragments[Math.floor(random() * fragments.length)] ?? "",
  );
}

/** The quiet projects of the corpus. */
function quietProjects(): Record<string, string>[] {
  const random = seededRandom(SEED);
  return Array.from({ length: PROJECT_COUNT }, () => ({
    Makefile: lines("DC := docker compose", ...picked(MAKE_FRAGMENTS, random)) + RECIPES,
    Dockerfile: lines("FROM node:22", ...picked(DOCKER_FRAGMENTS, random)),
    ...INCLUDED,
  }));
}

/** The reports of a dry run for the build files of a project, without the manifest. */
async function buildFileReports(project: Readonly<Record<string, string>>) {
  const migration = await migrateProject(
    {
      files: new InMemoryProjectFiles({ "package.json": MANIFEST, ...project }, [], {}, UNLISTED),
      rewriter: new StubCallbackRewriter(),
      scanner: new QuotedStringScanner(),
      readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
      logger: new RecordingLogger(),
    },
    { version: "1.0.0", isWrite: false },
  );
  return migration.files.filter((report) => report.path !== "package.json");
}

describe("migrateProject and projects with nothing to migrate", () => {
  it.each(quietProjects().map((project, index) => [index, project] as const))(
    "migrateProject leaves quiet project %i unchanged with no manual step",
    async (_, project) => {
      const reports = await buildFileReports(project);

      expect(reports).toEqual([]);
    },
  );

  it("the quiet corpus uses every fragment at least once", () => {
    const texts = quietProjects().flatMap((project) => [project.Makefile, project.Dockerfile]);

    const unused = [...MAKE_FRAGMENTS, ...DOCKER_FRAGMENTS].filter(
      (fragment) => !texts.some((text) => text?.includes(fragment)),
    );

    expect(unused).toEqual([]);
  });
});
