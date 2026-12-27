import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { migrated } from "../support/makefile-projects.js";

/**
 * A Windows path (`node_modules\.bin\openapi-typescript.cmd`) is a path only where cmd.exe or
 * PowerShell runs the text: a GitHub Actions step with `shell: cmd` or `shell: pwsh`, a job on a
 * Windows runner (whose default shell is PowerShell), a justfile whose `windows-shell` names
 * one, an npm script. There it is renamed; in a POSIX shell each `\` is an escape or a character
 * of one file name, so it gets a step (step 5 review round 2: 46c1a3d3 gave a step everywhere).
 */

/** A runner named by an expression, which the file does not resolve. */
const MATRIX_OS = ["$", "{{ matrix.os }}"].join("");
const BIN = "node_modules\\.bin\\openapi-typescript";
const workflow = (step: string): string =>
  `on: push\njobs:\n  a:\n    runs-on: windows-latest\n    steps:\n${step}`;
const linuxWorkflow = (step: string): string =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${step}`;

const RENAMED: readonly (readonly [string, string, string])[] = [
  [
    "a step with shell: cmd",
    ".github/workflows/a.yml",
    workflow(`      - shell: cmd\n        run: ${BIN}.cmd a.yaml -it\n`),
  ],
  [
    "a step with shell: pwsh",
    ".github/workflows/a.yml",
    workflow(`      - shell: pwsh\n        run: .\\${BIN} a.yaml -it\n`),
  ],
  [
    "a step on a Windows runner, whose default shell is PowerShell",
    ".github/workflows/a.yml",
    workflow(`      - run: ${BIN} a.yaml -it\n`),
  ],
  [
    "a job whose default shell is cmd",
    ".github/workflows/a.yml",
    linuxWorkflow(`      - run: ${BIN}.cmd a.yaml -it\n`).replace(
      "    steps:",
      "    defaults:\n      run:\n        shell: cmd\n    steps:",
    ),
  ],
  [
    "a step on a Windows runner named in a list of labels",
    ".github/workflows/a.yml",
    workflow(`      - run: ${BIN} a.yaml -it\n`).replace(
      "runs-on: windows-latest",
      "runs-on: [self-hosted, windows]",
    ),
  ],
  [
    "a step on a Windows runner named in the labels of a runner group",
    ".github/workflows/a.yml",
    workflow(`      - run: ${BIN} a.yaml -it\n`).replace(
      "runs-on: windows-latest",
      "runs-on:\n      group: builders\n      labels: [windows-2025]",
    ),
  ],
  [
    "a justfile whose windows-shell is cmd",
    "justfile",
    `set windows-shell := ["cmd.exe", "/c"]\ngen:\n    ${BIN}.cmd a.yaml -it\n`,
  ],
  [
    "a justfile with windows-powershell",
    "justfile",
    `set windows-powershell := true\ngen:\n    ${BIN} a.yaml -it\n`,
  ],
  [
    "a GitLab job on a hosted Windows runner",
    ".gitlab-ci.yml",
    `gen:\n  tags: [saas-windows-medium-amd64]\n  script:\n    - ${BIN} a.yaml -it\n`,
  ],
  [
    "a GitLab job on a hosted Windows runner, tags as a block list",
    ".gitlab-ci.yml",
    `gen:\n  tags:\n    - saas-windows-medium-amd64\n  script:\n    - ${BIN} a.yaml -it\n`,
  ],
];

const REPORTED: readonly (readonly [string, string, string])[] = [
  [
    "a step with shell: bash on a Windows runner",
    ".github/workflows/a.yml",
    workflow(`      - shell: bash\n        run: ${BIN} a.yaml -it\n`),
  ],
  [
    "a step on a runner named by an expression",
    ".github/workflows/a.yml",
    linuxWorkflow(`      - run: ${BIN} a.yaml -it\n`).replace("ubuntu-latest", MATRIX_OS),
  ],
  [
    "a step on a Linux runner",
    ".github/workflows/a.yml",
    linuxWorkflow(`      - run: ${BIN} a.yaml -it\n`),
  ],
  ["a justfile with no Windows shell", "justfile", `gen:\n    ${BIN}.cmd a.yaml -it\n`],
  [
    "a GitLab job on a runner of its own tag",
    ".gitlab-ci.yml",
    `gen:\n  tags: [windows]\n  script:\n    - ${BIN} a.yaml -it\n`,
  ],
  [
    "a GitLab job with a hosted Windows tag as a variable",
    ".gitlab-ci.yml",
    `variables:\n  tags: saas-windows-medium-amd64\ngen:\n  script:\n    - ${BIN} a.yaml -it\n`,
  ],
  [
    "a shebang recipe of bash in a justfile whose windows-shell is cmd",
    "justfile",
    `set windows-shell := ["cmd.exe", "/c"]\ngen:\n    #!/usr/bin/env bash\n    ${BIN} a.yaml -it\n`,
  ],
];

describe("migrateProject and a Windows path", () => {
  it.each(RENAMED)("migrateProject renames the bin in %s", async (_, path, text) => {
    const result = await migrated({ [path]: text });

    expect(result.files.get(path)).toContain("openapi-typesafe");
    expect(result.files.get(path)).toContain("--immutable");
  });

  it.each(REPORTED)("migrateProject keeps the bin in %s and names it", async (_, path, text) => {
    const result = await migrated({ [path]: text });

    expect(result.files.get(path) ?? text).toBe(text);
    expect(result.steps(path)).toContainEqual(
      expect.objectContaining({ kind: "old-name-in-command" }),
    );
  });

  it("migrateProject keeps a doubled \\ in a bash script, which names one file on Linux", async (context) => {
    const bash = bash5For(context);
    const script = "node_modules\\\\.bin\\\\openapi-typescript a.yaml -it\n";

    const run = spawnSync(bash, ["-c", `printf "[%s]" ${script}`], { encoding: "utf8" });
    const result = await migrated({ "gen.sh": `#!/bin/bash\n${script}` });

    expect(run.stdout).toBe("[node_modules\\.bin\\openapi-typescript][a.yaml][-it]");
    expect(result.files.get("gen.sh")).toBe(`#!/bin/bash\n${script}`);
  });
});
