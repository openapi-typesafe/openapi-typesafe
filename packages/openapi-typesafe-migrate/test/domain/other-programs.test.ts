import { describe, expect, it } from "vitest";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { otherProgramFindings } from "../../src/domain/other-programs.js";

/** One `script-not-shell` rule for code that a program other than a shell runs (ADR-048). */

const PYTHON = "import os; os.system('npx openapi-typescript a.yaml')";
const GENERATOR = "npx openapi-typescript a.yaml";
const just = (text: string) => migrateJustfile(text, "justfile");
const notShell = (location: string, shell: string) => [
  { kind: "script-not-shell", location, shell },
];

describe("otherProgramFindings", () => {
  it("otherProgramFindings gives one step for code that names an old package", () => {
    const pieces = [
      { code: PYTHON, place: 3, program: "python3" },
      { code: "print('x')", place: 9, program: "python3" },
    ];

    expect(otherProgramFindings(pieces, (offset) => `f:${offset}`)).toEqual([
      { offset: 3, manualStep: { kind: "script-not-shell", location: "f:3", shell: "python3" } },
    ]);
  });
});

describe("migrateJustfile and the programs of recipes", () => {
  it.each([
    ["set shell", `set shell := ["python3", "-c"]\ngen:\n    ${PYTHON}\n`, "justfile:3"],
    ["[script(…)]", `[script("python3")]\ngen:\n    ${PYTHON}\n`, "justfile:3"],
    [
      "[script] and its setting",
      `set script-interpreter := ['python3']\n[script]\ngen:\n    ${PYTHON}\n`,
      "justfile:4",
    ],
    ["two attributes", `[private, script('python3', '-u')]\ngen:\n    ${PYTHON}\n`, "justfile:3"],
    ["a first attribute", `[script( "python3" ) , private]\ngen:\n    ${PYTHON}\n`, "justfile:3"],
    [
      "a later item after a broken one",
      `[script('bash') x, script('python3')]\ngen:\n    ${PYTHON}\n`,
      "justfile:3",
    ],
  ])(
    "migrateJustfile gives a step for a recipe that %s runs in another program",
    (_, text, line) => {
      const migrated = just(text);

      expect(migrated).toEqual({ text, changes: [], manualSteps: notShell(line, "python3") });
    },
  );

  it.each([
    ["set shell", `set shell := ["bash", "-uc"]\ngen:\n    ${GENERATOR}\n`],
    ["a [script] attribute", `[script("bash")]\ngen:\n    ${GENERATOR}\n`],
    ["an attribute that is not [script]", `[private]\ngen:\n    ${GENERATOR}\n`],
    ["an attribute named like script", `[scripts('python3')]\ngen:\n    ${GENERATOR}\n`],
    ["script arguments that never close", `[script('python3'] \ngen:\n    ${GENERATOR}\n`],
    ["a quoted ) in the arguments", `[script('python3', ')')]\ngen:\n    ${GENERATOR}\n`],
  ])("migrateJustfile reads a recipe with a shell from %s as commands", (_, text) => {
    expect(just(text).text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
  });

  it("migrateJustfile reads a [script] recipe of a shell whole", () => {
    // Only one shell reading the body whole ends the here-document at its delimiter line.
    const body = ["cat <<EOF > notes.txt", "data", "EOF", GENERATOR].map((line) => `    ${line}`);
    const text = `[script("bash")]\ngen:\n${body.join("\n")}\n`;

    expect(just(text).text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
  });

  it("migrateJustfile keeps a recipe after an attribute line of another recipe apart", () => {
    const text = `[script("python3")]\na:\n    print(1)\n\nb:\n    ${GENERATOR}\n`;

    expect(just(text).text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
  });
});

describe("migrateDockerfile and the shebang of a bare RUN", () => {
  it("migrateDockerfile gives a step for a body whose shebang names another program", () => {
    const text = `FROM node\nRUN <<EOF\n#!/usr/bin/env python3\n${PYTHON}\nEOF\n`;

    const migrated = migrateDockerfile(text, "Dockerfile");

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual(notShell("Dockerfile:3", "/usr/bin/env python3"));
  });

  it("migrateDockerfile reads a body whose shebang names a shell as commands", () => {
    const text = `FROM node\nRUN <<EOF\n#!/bin/bash\n${GENERATOR}\nEOF\n`;

    expect(migrateDockerfile(text, "Dockerfile").text).toBe(
      text.replace("openapi-typescript", "openapi-typesafe"),
    );
  });
});
