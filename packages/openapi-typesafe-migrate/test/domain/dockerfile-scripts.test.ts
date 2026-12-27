import { describe, expect, it } from "vitest";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
const migrate = (text: string) => migrateDockerfile(text, "Dockerfile");
const renamed = (text: string): string =>
  text.replace("openapi-typescript", "openapi-typesafe").replace("-it", "--immutable");

describe("migrateDockerfile and the shell text of instructions", () => {
  it.each([
    ["a bare here-document", ["RUN <<EOF", "npx openapi-typescript a.yaml -it", "EOF"]],
    ["a quoted delimiter", ['RUN <<"EOF"', "npx openapi-typescript a.yaml -it", "EOF"]],
    ["tabs that <<- takes off", ["RUN <<-EOF", "\tnpx openapi-typescript a.yaml -it", "\tEOF"]],
    ["a body with no delimiter line", ["RUN <<EOF", "npx openapi-typescript a.yaml -it"]],
    ["RUN flags", ["RUN --mount=type=cache,target=/root/.npm npx openapi-typescript a.yaml -it"]],
  ])("migrateDockerfile renames the script of %s", (_, instruction) => {
    const text = lines("FROM node:22", ...instruction);

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateDockerfile reports a flag that a JSON escape writes, which has no one place", () => {
    const text = lines("FROM node:22", 'RUN ["sh", "-c", "openapi-typescript a.yaml -\\u0069t"]');

    const migrated = migrate(text);

    expect(migrated.text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
    expect(migrated.manualSteps).toEqual([
      { kind: "split-flag", location: "Dockerfile:2", flag: "-it" },
    ]);
  });

  it("migrateDockerfile reports a shell form that a SHELL of another program runs", () => {
    const text = lines(
      "FROM node:22",
      'SHELL ["python3", "-c"]',
      "RUN import os; os.system('npx openapi-typescript a.yaml')",
    );

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      { kind: "script-not-shell", location: "Dockerfile:3", shell: "python3 -c" },
    ]);
  });

  it("migrateDockerfile reads a shell form as shell again in the stage after a SHELL", () => {
    const text = lines(
      "FROM node:22",
      'SHELL ["python3", "-c"]',
      "FROM node:22",
      "RUN npx openapi-typescript a.yaml -it",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateDockerfile reads a shell form after a SHELL that is a shell", () => {
    const text = lines(
      "FROM node:22",
      'SHELL ["/bin/bash", "-o", "pipefail", "-c"]',
      "RUN npx openapi-typescript a.yaml -it",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });

  const WINDOWS_RUN = "RUN node_modules\\.bin\\openapi-typescript a.yaml -it";

  it.each([
    ["PowerShell", ['SHELL ["pwsh", "-c"]']],
    ["cmd.exe", ['SHELL ["cmd", "/S", "/C"]']],
    [
      "a later SHELL of PowerShell",
      ['SHELL ["/bin/sh", "-c"]', 'SHELL ["powershell", "-Command"]'],
    ],
  ])("migrateDockerfile renames a Windows path after a SHELL of %s", (_, shells) => {
    const text = lines("FROM node:22", ...shells, WINDOWS_RUN);

    expect(migrate(text).text).toBe(renamed(text));
  });

  it.each([
    ["by its name (d-from-stage)", ["FROM node:22 AS base", 'SHELL ["pwsh", "-c"]', "FROM base"]],
    ["by a name in other case", ["FROM node:22 AS Base", 'SHELL ["pwsh", "-c"]', "FROM BASE"]],
    ["by its number", ["FROM node:22", 'SHELL ["pwsh", "-c"]', "FROM 0"]],
    [
      "through a chain of stages",
      ["FROM node:22 AS a", 'SHELL ["pwsh", "-c"]', "FROM a AS b", "FROM b"],
    ],
  ])("migrateDockerfile keeps the SHELL of a stage that a FROM names %s", (_, stages) => {
    const text = lines(...stages, WINDOWS_RUN);

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateDockerfile starts a FROM of an image with the default shell (d-from-other)", () => {
    const text = lines("FROM node:22 AS base", 'SHELL ["pwsh", "-c"]', "FROM node:22", WINDOWS_RUN);

    expect(migrate(text).manualSteps.map((step) => step.kind)).toEqual(["old-name-in-command"]);
  });

  it.each([
    [
      "after a later SHELL of a POSIX shell",
      ['SHELL ["pwsh", "-c"]', 'SHELL ["/bin/sh", "-c"]', WINDOWS_RUN],
    ],
    ["in the next stage", ['SHELL ["pwsh", "-c"]', "FROM node:22", WINDOWS_RUN]],
    [
      "in a body whose shebang names bash",
      ['SHELL ["pwsh", "-c"]', "RUN <<EOF", "#!/bin/bash", WINDOWS_RUN.slice(4), "EOF"],
    ],
  ])("migrateDockerfile reads a Windows path %s as POSIX, with a step", (_, instructions) => {
    const text = lines("FROM node:22", ...instructions);

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps.map((step) => step.kind)).toEqual(["old-name-in-command"]);
  });

  it("migrateDockerfile closes a bare <<- body at its tab-indented delimiter", () => {
    const text = lines(
      "FROM node:22",
      "RUN <<-EOF",
      "\techo a",
      "\tEOF",
      "RUN npx openapi-typescript a.yaml -it",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateDockerfile reads a RUN <<EOF with a command on its line as a shell form", () => {
    const text = lines(
      "FROM node:22",
      "RUN <<EOF bash",
      "npx openapi-typescript a.yaml -it",
      "EOF",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateDockerfile gives a step for a body that a program on the RUN line reads", () => {
    const text = lines("FROM node:22", "RUN <<EOF python3", "npx openapi-typescript a.yaml", "EOF");

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps.map(({ kind }) => kind)).toEqual(["old-name-in-command"]);
  });

  it("migrateDockerfile reads a RUN <<EOF with a command after `;` as a shell form", () => {
    const text = lines(
      "FROM node:22",
      "RUN <<EOF; npx openapi-typescript a.yaml -it",
      "echo x",
      "EOF",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateDockerfile keeps a bare << body open at a tab-indented delimiter", () => {
    // Only `<<-` takes tabs off the delimiter line, so `\tEOF` is a body line of `<<`.
    const text = lines(
      "FROM node:22",
      "RUN <<EOF",
      "\tEOF",
      "npx openapi-typescript a.yaml -it",
      "EOF",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });
});
