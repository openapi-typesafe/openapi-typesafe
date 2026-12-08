import { afterAll, describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { programFolders } from "../../src/application/direnv-start-paths.js";
import { documentStrings } from "../../src/domain/config-documents.js";
import { GENERATOR_COMMAND, MIGRATED_GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { scriptFindings } from "../../src/domain/shell-policy/script-findings.js";
import { type SourcedRead, SourcedScripts } from "../../src/domain/shell-policy/sourced-scripts.js";
import { applyTextEdits } from "../../src/domain/text-edits.js";
import { DEFAULT_YAML_FILE, GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument, type ShellRun } from "../support/shell-argv.js";

/**
 * A bare generator name after a PATH change, as the simplification's eighth round asked: a
 * folder that the change adds and that holds a file of the generator's name makes the shell run
 * that file, which the migration does not rename. Bash 5 runs each script in a folder whose
 * `bin` holds such a wrapper, which prints `wrapper` before its arguments.
 */

const WRAPPER = "wrapper";
/** A program of the generator's name that prints its name before its arguments. */
const named = (name: string) => `#!/bin/sh\nprintf '%s\\037' "${name}" "$@"\n`;
const FILES: Readonly<Record<string, string>> = {
  [GENERATOR_COMMAND]: named(GENERATOR_COMMAND),
  [MIGRATED_GENERATOR_COMMAND]: named(MIGRATED_GENERATOR_COMMAND),
  "bin/openapi-typescript": `#!/bin/sh\nprintf '${WRAPPER}\\037%s\\037' "$@"\n`,
  "tools/readme.txt": "tools\n",
  "path.env": "PATH=./bin:$PATH\n",
  "paths.env": "PATH=./bin:$PATH\nPATH=./tools:$PATH\n",
  "other.env": "PATH=./tools:$PATH\n",
};
const USE = "openapi-typescript a.yaml -it";

/** The project as the application lists it: `bin` holds a file of the generator's name. */
const PROGRAMS = programFolders(new Set(Object.keys(FILES)));

const siteOf = () => {
  const readOf = (path: string): SourcedRead => {
    const text = FILES[path];
    return text === undefined ? { kind: "missing" } : { kind: "read", text };
  };
  return { scripts: new SourcedScripts(readOf), folders: [""], programs: PROGRAMS };
};

const migrated = (text: string) => scriptFindings(text, () => "s.sh", { sourced: siteOf() });

interface PathCase {
  readonly name: string;
  readonly text: string;
  readonly run?: ShellRun;
}

const KNOWN: readonly PathCase[] = [
  { name: "no PATH change", text: `${USE}\n` },
  { name: "an added folder with no wrapper", text: `export PATH="$PWD/tools:$PATH"\n${USE}\n` },
  {
    name: "an added node_modules/.bin",
    text: `export PATH="$PWD/node_modules/.bin:$PATH"\n${USE}\n`,
  },
  { name: "a runner after a wrapper folder", text: `PATH=./bin:$PATH npx ${USE}\n` },
  { name: "a prefix of another command", text: `PATH=./bin:$PATH true\n${USE}\n` },
  { name: "a sourced file that adds another folder", text: `. ./other.env\n${USE}\n` },
];

const WRAPPED: readonly PathCase[] = [
  { name: "an exported PATH", text: `export PATH="$PWD/bin:$PATH"\n${USE}\n` },
  { name: "a PATH prefix", text: `PATH=./bin:$PATH ${USE}\n` },
  { name: "a PATH given by env", text: `env PATH=./bin:$PATH ${USE}\n` },
  { name: "a relative folder", text: `PATH=bin:$PATH\n${USE}\n` },
  { name: "a chain of sets", text: `PATH=./bin:$PATH\nPATH=./tools:$PATH\n${USE}\n` },
  { name: "a sourced file that adds the folder", text: `. ./path.env\n${USE}\n` },
  { name: "a sourced file that adds it, then another", text: `. ./paths.env\n${USE}\n` },
  {
    name: "a sourced folder before one the script adds",
    text: `. ./path.env\nexport PATH="$PWD/tools:$PATH"\n${USE}\n`,
  },
  {
    name: "a folder the tool cannot read",
    text: `PATH=$EXTRA:$PATH\n${USE}\n`,
    run: { environment: { EXTRA: "bin" } },
  },
];

describe("a bare generator name after a PATH change, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5, FILES);
  afterAll(() => runner?.close());
  const runOf = (text: string, run: ShellRun = {}) => runner?.run(text, run) ?? [];

  it.for(KNOWN)("$name renames, and bash runs the renamed argv", (known, context) => {
    bash5For(context);
    const before = runOf(known.text, known.run);

    const found = migrated(known.text);

    expect(found.manualSteps).toEqual([]);
    expect(before).toContain(GENERATOR_COMMAND);
    expect(before).not.toContain(WRAPPER);
    expect(runOf(applyTextEdits(known.text, found.edits), known.run)).toEqual(
      before.map(renamedArgument),
    );
  });

  it.for(WRAPPED)("$name may run the wrapper", (wrapped, context) => {
    bash5For(context);

    expect(runOf(wrapped.text, wrapped.run)[0]).toBe(WRAPPER);
  });

  it.each(WRAPPED)("$name keeps the name with a step", (wrapped) => {
    const found = migrated(wrapped.text);

    expect(found.changes).toEqual([]);
    expect(found.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", word: "openapi-typescript" }),
    ]);
  });

  it("names a wrapper the project holds, and a folder it cannot read", () => {
    const wrapper = migrated(`PATH=./bin:$PATH ${USE}\n`).manualSteps;
    const open = migrated(`PATH=$EXTRA:$PATH\n${USE}\n`).manualSteps;

    expect(wrapper).toEqual([expect.objectContaining({ searchPath: "wrapper" })]);
    expect(open).toEqual([expect.objectContaining({ searchPath: "open" })]);
  });

  it.each([
    ["a home folder", "$HOME/bin", undefined],
    ["a system folder", "/usr/local/bin", undefined],
    ["a folder out of the project", "../bin", undefined],
    ["another absolute folder", "/app/bin", "open"],
    ["the project folder of a GitHub run", "$GITHUB_WORKSPACE/bin", "wrapper"],
    ["the project folder of a GitLab run", `$\{CI_PROJECT_DIR}/bin`, "wrapper"],
    ["a command's output", "$(pwd)/bin", "wrapper"],
  ])("reads %s added to PATH", (_, folder, searchPath) => {
    const steps = migrated(`export PATH="${folder}:$PATH"\n${USE}\n`).manualSteps;

    expect(steps).toEqual(
      searchPath === undefined ? [] : [expect.objectContaining({ searchPath })],
    );
  });

  it("without the project's files an added project folder may hold a wrapper", () => {
    const found = scriptFindings(`export PATH="$PWD/tools:$PATH"\n${USE}\n`, () => "s.sh");

    expect(found.manualSteps).toEqual([expect.objectContaining({ searchPath: "open" })]);
  });
});

const yaml = createYamlTextReader();
const migrateYaml = (text: string, kind = DEFAULT_YAML_FILE) => {
  const read = yaml.read(text);
  const strings = read.kind === "read" ? documentStrings(read.documents) : [];
  return migrateYamlCommands(text, "ci.yml", strings, { ...kind, programs: PROGRAMS });
};
const github = (first: string) =>
  "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n" +
  `    steps:\n      - run: ${first}\n      - run: ${USE}\n`;

describe("a PATH change of a CI job", () => {
  it.each([
    [
      "a GitHub step that adds the folder to $GITHUB_PATH",
      github('echo "$PWD/bin" >> $GITHUB_PATH'),
      DEFAULT_YAML_FILE,
    ],
    [
      "two GitHub steps that add the folder, then another",
      "on: push\njobs:\n  a:\n    steps:\n" +
        '      - run: echo "$PWD/bin" >> $GITHUB_PATH\n' +
        '      - run: echo "$PWD/tools" >> $GITHUB_PATH\n' +
        `      - run: ${USE}\n`,
      DEFAULT_YAML_FILE,
    ],
    [
      "a GitHub step that adds a folder it cannot read",
      github('echo "$DIR" >> "$GITHUB_PATH"'),
      DEFAULT_YAML_FILE,
    ],
    [
      "GitLab variables that add the folder",
      `job:\n  variables:\n    PATH: "$CI_PROJECT_DIR/bin:$PATH"\n  script:\n    - ${USE}\n`,
      GITLAB_CI_FILE,
    ],
    [
      "a GitLab before_script that adds the folder before a script item's",
      `job:\n  before_script:\n    - export PATH="$PWD/bin:$PATH"\n  script:\n` +
        `    - export PATH="$PWD/tools:$PATH"\n    - ${USE}\n`,
      GITLAB_CI_FILE,
    ],
    [
      "GitLab items that add the folder, then two others",
      `job:\n  before_script:\n    - export PATH="$PWD/bin:$PATH"\n    - export PATH="$PWD/tools:$PATH"\n` +
        `  script:\n    - export PATH="$PWD/tools:$PATH"\n    - ${USE}\n`,
      GITLAB_CI_FILE,
    ],
    [
      "a GitLab before_script that adds the folder",
      `job:\n  before_script:\n    - export PATH="$PWD/bin:$PATH"\n  script:\n    - ${USE}\n`,
      GITLAB_CI_FILE,
    ],
  ])("migrateYamlCommands keeps the name after %s", (_, text, kind) => {
    const migratedYaml = migrateYaml(text, kind);

    expect(migratedYaml.changes).toEqual([]);
    expect(migratedYaml.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", word: "openapi-typescript" }),
    ]);
  });

  it.each([
    [
      "a GitHub step that adds a folder with no wrapper",
      github('echo "$PWD/tools" >> $GITHUB_PATH'),
    ],
    ["a GitHub step that adds the folder to $GITHUB_ENV only", github("echo A=bin >> $GITHUB_ENV")],
  ])("migrateYamlCommands renames after %s", (_, text) => {
    const migratedYaml = migrateYaml(text);

    expect(migratedYaml.manualSteps).toEqual([]);
    expect(migratedYaml.changes).toHaveLength(2);
  });
});
