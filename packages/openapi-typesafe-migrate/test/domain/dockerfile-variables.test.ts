import { describe, expect, it } from "vitest";
import { escapeCharacter } from "../../src/domain/dockerfile-instructions.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
const migrate = (text: string) => migrateDockerfile(text, "Dockerfile");
const renamed = (text: string): string =>
  text
    .replaceAll("openapi-typescript", "openapi-typesafe")
    .replaceAll("-it", "--immutable")
    .replaceAll("--redoc", "--redocly");
const BACKTICK = "`";
const dollar = (text: string): string => ["$", text].join("");

describe("migrateDockerfile and ENV and ARG values", () => {
  it.each([
    ["ENV GEN=node_modules/.bin/openapi-typescript\\ --redoc\\ r.yaml", "RUN $GEN api.yaml"],
    ['ENV G2="npx "openapi-typescript', "RUN $G2 api.yaml -it"],
    ["ENV GEN='npx openapi-typescript -it'", "RUN $GEN api.yaml"],
    ['ENV GEN "npx openapi-typescript"', "RUN $GEN api.yaml -it"],
    ["ENV A=1 GEN=npx\\ openapi-typescript", "RUN $GEN api.yaml -it"],
    ['ENV GEN="npx \\', '  openapi-typescript"', "RUN $GEN api.yaml -it"],
    ['ENV GEN="npx \\"openapi-typescript\\""', "RUN $GEN api.yaml -it"],
    ['ENV GEN="\\"npx\\" openapi-typescript"', "RUN $GEN api.yaml -it"],
    [`ENV GEN=${dollar("{GEN:-npx\\ openapi-typescript}")}`, "RUN $GEN api.yaml"],
  ])("migrateDockerfile renames the generator command that %s sets", (...instructions) => {
    const text = lines("FROM node:22", ...instructions);

    const migrated = migrate(text);

    expect(migrated.text).toBe(renamed(text));
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateDockerfile keeps a parameter default whole in a value", () => {
    const text = lines(
      "FROM node:22",
      `ENV GEN="${dollar("{GEN:-npx openapi-typescript}")}"`,
      "RUN $GEN api.yaml -it",
    );

    const migrated = migrate(text);

    // GEN may come from outside, so the run keeps -it, and the value keeps the old name.
    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      {
        kind: "old-name-in-command",
        location: "Dockerfile:2",
        word: "openapi-typescript",
        calledWith: { location: "Dockerfile:3", flags: ["-it"] },
      },
      {
        kind: "variable-not-only-generator",
        location: "Dockerfile:3",
        variable: "$GEN",
        flags: ["-it"],
        keptAt: "Dockerfile:2",
      },
    ]);
  });

  it("migrateDockerfile reads the values of a Dockerfile whose escape character is a backtick", () => {
    const text = lines(
      `# escape=${BACKTICK}`,
      "FROM node:22",
      `ENV GEN=npx${BACKTICK} openapi-typescript`,
      "RUN $GEN api.yaml -it",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });

  // ADR-048: a step names its word as the Source writes it, the continued line too.
  it("migrateDockerfile reports an old name that a continued line splits in a value", () => {
    const text = lines(
      "FROM node:22",
      "ENV GEN=npx\\ openapi-type\\",
      "script",
      "RUN $GEN api.yaml",
    );

    expect(migrate(text).manualSteps).toEqual([
      { kind: "old-name-in-command", location: "Dockerfile:2", word: "openapi-type\\\nscript" },
    ]);
  });

  it("migrateDockerfile reports an old name that an escape splits in a value", () => {
    const text = lines("FROM node:22", "ENV GEN=npx\\ openapi-type\\script", "RUN $GEN api.yaml");

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      { kind: "old-name-in-command", location: "Dockerfile:2", word: "openapi-type\\script" },
    ]);
  });
});

describe("escapeCharacter", () => {
  it.each([
    [lines("FROM node"), "\\"],
    [lines(`# escape=${BACKTICK}`, "FROM node"), BACKTICK],
    [lines(`# ESCAPE=${BACKTICK}`, "FROM node"), BACKTICK],
    [lines("# syntax=docker/dockerfile:1", `#escape = ${BACKTICK}`, "FROM node"), BACKTICK],
    [lines("FROM node", `# escape=${BACKTICK}`), "\\"],
    [lines("# a comment", `# escape=${BACKTICK}`, "FROM node"), "\\"],
  ])("escapeCharacter of %j is %s", (text, escapeMark) => {
    expect(escapeCharacter(text)).toBe(escapeMark);
  });
});
