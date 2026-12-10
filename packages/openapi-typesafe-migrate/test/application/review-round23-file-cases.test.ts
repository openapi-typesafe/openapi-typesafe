import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The file cases of the twenty-third review (ADR-048, twenty-fifth review): a file that a shell
 * runs is found through the shared command reader, whatever launches the shell; a command
 * written as an array of strings in a data file keeps its step; a line an `echo` writes to a
 * GitHub Actions environment file is read as an assignment, and step outputs are values.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });
const LEFT = "old-name-left";
const OLD_NAME = "old-name-in-command";
const COMMANDS = "ci/cmds.txt";
const OLD_LINE = "npx openapi-typescript a.yaml -it\n";
const NEW_LINE = "npx openapi-typesafe a.yaml --immutable\n";

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

describe("migrateProject and files that a shell runs in round 23", () => {
  // The class guard: each way of handing a file to a shell reads it as shell.
  it.each([
    "bash < ci/cmds.txt",
    "< ci/cmds.txt sh",
    "sudo bash ci/cmds.txt",
    "env A=1 bash ci/cmds.txt",
    "timeout 60 bash ci/cmds.txt",
    "nohup sh ci/cmds.txt",
    "exec bash ci/cmds.txt",
    "nice -n 5 bash ci/cmds.txt",
    "bash -o pipefail ci/cmds.txt",
    "bash -eo pipefail ci/cmds.txt",
    'eval "$(cat ci/cmds.txt)"',
    'C="$(cat ci/cmds.txt)"\neval "$C"',
    "xargs -a ci/cmds.txt -I{} sh -c {}",
    'while read -r l; do eval "$l"; done < ci/cmds.txt',
    "cat ci/a.txt ci/cmds.txt | sh",
  ])("migrateProject reads the file of %s as shell", async (line) => {
    const { files } = await migrated({ "gen.sh": `${line}\n`, [COMMANDS]: OLD_LINE });

    expect(files[COMMANDS]).toBe(NEW_LINE);
  });

  it("migrateProject reads `-o pipefail` as an option, not as the file a shell runs", async () => {
    const { files } = await migrated({ "gen.sh": "bash -o pipefail\n", pipefail: OLD_LINE });

    expect(files.pipefail).toBe(OLD_LINE);
  });
});

describe("migrateProject and array commands in data files in round 23", () => {
  // Regression guard: round 22 read a structured file line by line, so a command whose words
  // are list items (`"npx",` on one line, `"openapi-typescript",` on the next) went silent.
  it.each([
    ["fly.toml", '[processes]\napp = ["npx",\n  "openapi-typescript", "a.yaml"]\n'],
    ["fly.toml", '[deploy]\nrelease_command = ["npx", "openapi-typescript", "a.yaml"]\n'],
    [
      "ecosystem.config.json",
      '{\n  "apps": [{\n    "script": "npx",\n    "args": [\n      "openapi-typescript",\n      "a.yaml"\n    ]\n  }]\n}',
    ],
    [
      "tools/run.json",
      '{\n  "cmd": [\n    "npx",\n    "openapi-typescript",\n    "a.yaml"\n  ]\n}',
    ],
    ["tools/run.json", '{\n  "cmd": [\n    "openapi-typescript",\n    "a.yaml",\n    "-o"\n  ]\n}'],
    ["tools/run.yaml", "cmd:\n  - npx\n  - openapi-typescript\n  - a.yaml\n"],
    ["tools/run.yaml", "cmd: [npx, openapi-typescript, a.yaml]\n"],
  ])("migrateProject keeps the step of an array command in %s", async (file, text) => {
    const { steps } = await migrated({ [file]: text });

    expect(steps.map(({ kind }) => kind)).toEqual([LEFT]);
  });

  it.each([
    ["tools.toml", 'openapi-typescript = "7.0.0"\n'],
    ["tools/list.json", '{\n  "names": [\n    "openapi-typescript",\n    "zod"\n  ]\n}'],
  ])("migrateProject gives no step for data in %s", async (file, text) => {
    const { steps } = await migrated({ [file]: text });

    expect(steps).toEqual([]);
  });
});

const workflow = (...steps: readonly string[]): string =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${steps.join("\n")}\n`;
const WORKFLOW = ".github/workflows/a.yml";

describe("migrateProject and GitHub Actions environment files in round 23", () => {
  // Regression guard: round 21 made what `echo` writes text, so a command written to
  // `$GITHUB_ENV` and run by a later step was neither read nor renamed.
  it.each([
    ["GITHUB_ENV", '      - run: echo "C=npx openapi-typescript a.yaml -it" >> "$GITHUB_ENV"'],
    [
      "GITHUB_OUTPUT",
      '      - id: c\n        run: echo "cmd=npx openapi-typescript a.yaml -it" >> "$GITHUB_OUTPUT"',
    ],
  ])("migrateProject renames a command written to $%s", async (_, step) => {
    const text = workflow(step);

    const { files } = await migrated({ [WORKFLOW]: text });

    expect(files[WORKFLOW]).toBe(
      text.replace("openapi-typescript a.yaml -it", NEW_LINE.slice(4, -1)),
    );
  });

  it("migrateProject reads a step output a later step names as a value", async () => {
    const text = workflow(
      '      - id: f\n        run: echo "flags=$X" >> "$GITHUB_OUTPUT"',
      `      - run: npx openapi-typescript a.yaml \${{ steps.f.outputs.flags }}`,
    );

    const { steps } = await migrated({ [WORKFLOW]: text });

    expect(steps.map(({ kind }) => kind)).toContain(OLD_NAME);
  });

  it("migrateProject reads a literal $GITHUB_ENV write that a later step uses", async () => {
    const text = workflow(
      '      - run: echo "FLAGS=--alphabetize" >> $GITHUB_ENV',
      "      - run: npx openapi-typescript a.yaml $FLAGS -it",
    );

    const { files } = await migrated({ [WORKFLOW]: text });

    expect(files[WORKFLOW]).toContain("npx openapi-typesafe a.yaml $FLAGS --immutable");
  });
});
