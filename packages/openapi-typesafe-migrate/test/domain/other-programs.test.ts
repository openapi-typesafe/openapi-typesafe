import { describe, expect, it } from "vitest";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { otherProgramFindings } from "../../src/domain/other-programs.js";
import { programName } from "../../src/domain/program-shells.js";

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
  // Each step names the program with all the words its setting or attribute gives.
  it.each([
    ["set shell", `set shell := ["python3", "-c"]\ngen:\n    ${PYTHON}\n`, 3, "python3 -c"],
    ["[script(…)]", `[script("python3")]\ngen:\n    ${PYTHON}\n`, 3, "python3"],
    [
      "[script] and its setting",
      `set script-interpreter := ['python3']\n[script]\ngen:\n    ${PYTHON}\n`,
      4,
      "python3",
    ],
    [
      "two attributes",
      `[private, script('python3', '-u')]\ngen:\n    ${PYTHON}\n`,
      3,
      "python3 -u",
    ],
    [
      "env before python3",
      `set shell := ["/usr/bin/env", "python3", "-c"]\ngen:\n    ${PYTHON}\n`,
      3,
      "/usr/bin/env python3 -c",
    ],
    [
      "env -S of python3",
      `set shell := ["env", "-S", "python3 -u", "-c"]\ngen:\n    ${PYTHON}\n`,
      3,
      "env -S python3 -u -c",
    ],
    ["a first attribute", `[script( "python3" ) , private]\ngen:\n    ${PYTHON}\n`, 3, "python3"],
    [
      "a later item after a broken one",
      `[script('bash') x, script('python3')]\ngen:\n    ${PYTHON}\n`,
      3,
      "python3",
    ],
  ])(
    "migrateJustfile gives a step for a recipe that %s runs in another program",
    (_, text, line, shell) => {
      const migrated = just(text);

      expect(migrated).toEqual({
        text,
        changes: [],
        manualSteps: notShell(`justfile:${line}`, shell),
      });
    },
  );

  it.each([
    ["set shell", `set shell := ["bash", "-uc"]\ngen:\n    ${GENERATOR}\n`],
    ["a [script] attribute", `[script("bash")]\ngen:\n    ${GENERATOR}\n`],
    ["an attribute that is not [script]", `[private]\ngen:\n    ${GENERATOR}\n`],
    ["env before bash", `set shell := ["/usr/bin/env", "bash", "-c"]\ngen:\n    ${GENERATOR}\n`],
    ["busybox before sh", `set shell := ['busybox', 'sh', '-c']\ngen:\n    ${GENERATOR}\n`],
    ["env -S of bash", `set shell := ["env", "-S", "bash -e", "-c"]\ngen:\n    ${GENERATOR}\n`],
    ["a shebang of env -S bash", `gen:\n    #!/usr/bin/env -S "bash" -e\n    ${GENERATOR}\n`],
    [
      "a nix dev shell before bash",
      `set shell := ["nix", "develop", "-c", "bash", "-c"]\ngen:\n    ${GENERATOR}\n`,
    ],
    [
      "a Windows path with blanks",
      `set shell := ["C:/Program Files/Git/bin/bash.exe", "-c"]\ngen:\n    ${GENERATOR}\n`,
    ],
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

describe("migrateDockerfile and a SHELL that starts a shell", () => {
  it.each([
    ["busybox before sh", '["busybox", "sh", "-c"]'],
    ["env before bash", '["/usr/bin/env", "bash", "-c"]'],
    ["a Windows path with blanks", '["C:\\\\Program Files\\\\Git\\\\bin\\\\bash.exe", "-c"]'],
  ])("migrateDockerfile reads a shell form after a SHELL of %s as commands", (_, shell) => {
    const text = `FROM node\nSHELL ${shell}\nRUN ${GENERATOR}\n`;

    expect(migrateDockerfile(text, "Dockerfile").text).toBe(
      text.replace("openapi-typescript", "openapi-typesafe"),
    );
  });
});

describe("programName", () => {
  it.each([
    [["/usr/bin/env", "-S", "bash", "-e"], "bash"],
    [["busybox", "sh", "-c"], "sh"],
    [["nix", "develop", "-c", "bash", "-c"], "bash"],
    [["C:/Program Files/Git/bin/bash.exe", "-c"], "bash"],
    [["C:\\Tools\\pwsh.EXE"], "pwsh"],
    [["/usr/bin/env", "python3"], "python3"],
    [["env", "-S", "bash -e", "-c"], "bash"],
    [["env", "--split-string=python3 -u"], "python3"],
    [["env"], "env"],
    [[], ""],
  ])("programName of %j is %s", (words, name) => {
    expect(programName(words)).toBe(name);
  });
});
