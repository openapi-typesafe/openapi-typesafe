import { describe, expect, it } from "vitest";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The file cases of the twenty-fourth review (ADR-048, twenty-sixth review): the files a shell
 * runs in more ways (globs, `find -exec`, `bash -s`, `mapfile` then `eval`, a path from the
 * script's folder, stdbuf, an option's value), a run of a file the tool cannot name, a CI file
 * it cannot read, and every form of a write to a GitHub Actions environment file.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } });
const COMMANDS = "ci/cmds.txt";
const OLD_LINE = "npx openapi-typescript a.yaml -it\n";
const NEW_LINE = "npx openapi-typesafe a.yaml --immutable\n";
const WORKFLOW = ".github/workflows/a.yml";

/** A workflow whose job runs `steps`, each a YAML item of the steps list. */
const workflow = (...steps: readonly string[]): string =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${steps.map((step) => `      - ${step}\n`).join("")}`;

/** The project's files and the kinds and places of its steps after the migration. */
async function migrated(files: Readonly<Record<string, string>>) {
  const result = await migratedMakefile({ "package.json": MANIFEST, ...files }, {});
  const steps = result.allSteps.map((step) => ({
    kind: step.kind,
    location: "location" in step ? step.location : undefined,
  }));
  return { files: result.files, steps };
}

describe("migrateProject and files that a shell runs in round 24", () => {
  // The class guard: each way of handing a file to a shell reads it as shell (round 23's list
  // in review-round23-file-cases.test.ts, and these).
  it.each([
    "cat ci/*.txt | sh",
    "cat ci/a.txt \\\n  ci/cmds.txt | sh",
    "stdbuf -oL bash ci/cmds.txt",
    "bash --rcfile /dev/null ci/cmds.txt",
    "find ci -name cmds.txt -exec bash {} \\;",
    "find . -name '*.txt' -exec sh {} \\;",
    "bash -s -- -x < ci/cmds.txt",
    `mapfile -t L < ci/cmds.txt && eval "\${L[0]}"`,
    'readarray L < ci/cmds.txt; eval "$L"',
  ])("migrateProject reads the file of %s as shell", async (line) => {
    const files = { "gen.sh": `${line}\n`, [COMMANDS]: OLD_LINE, "ci/a.txt": "echo start\n" };

    const { files: after } = await migrated(files);

    expect(after[COMMANDS]).toBe(NEW_LINE);
  });

  it.each([
    'bash "$(dirname "$0")/cmds.txt"',
    `bash "\${0%/*}/cmds.txt"`,
    'sh "$(cd "$(dirname "$0")" && pwd)/cmds.txt"',
  ])("migrateProject reads the file beside the script of %s", async (line) => {
    const files = { "ci/run.sh": `${line}\n`, [COMMANDS]: OLD_LINE, "gen.sh": "bash ci/run.sh\n" };

    const { files: after } = await migrated(files);

    expect(after[COMMANDS]).toBe(NEW_LINE);
  });

  it("migrateProject reads `--rcfile`'s value as an option's, not as the file a shell runs", async () => {
    const { files } = await migrated({ "gen.sh": "bash --rcfile rc.txt\n", "rc.txt": OLD_LINE });

    expect(files["rc.txt"]).toBe(OLD_LINE);
  });

  // The class guard of unknown runs: a shell that runs a file the tool cannot name may run any,
  // so each unread file that names the old generator gets a step.
  it.each(["echo ci/cmds.txt | xargs bash", 'for f in "$@"; do bash "$f"; done'])(
    "migrateProject gives a step for the files that %s may run",
    async (line) => {
      const { files, steps } = await migrated({ "gen.sh": `${line}\n`, [COMMANDS]: OLD_LINE });

      expect(files[COMMANDS]).toBe(OLD_LINE);
      expect(steps).toContainEqual({ kind: "old-name-left", location: `${COMMANDS}:1` });
    },
  );

  it("migrateProject keeps a text file no run names, with one step at its command", async () => {
    const { files, steps } = await migrated({
      "gen.sh": "bash ci/other.sh\n",
      [COMMANDS]: OLD_LINE,
    });

    // Not run, so not renamed; a command-shaped line of a `.txt` is still reported (ADR-048,
    // "Fail closed": a text file is read for command shape).
    expect(files[COMMANDS]).toBe(OLD_LINE);
    expect(steps).toEqual([{ kind: "old-name-left", location: `${COMMANDS}:1` }]);
  });

  it("migrateProject reports a CI file it cannot read that hands a file to a shell", async () => {
    const broken = workflow("run: cat ci/a.txt \\\n  ci/cmds.txt | sh");

    const { steps } = await migrated({ [WORKFLOW]: broken, [COMMANDS]: OLD_LINE });

    expect(steps.map(({ kind }) => kind)).toContain("config-unreadable");
  });
});

describe("migrateProject and GitHub Actions environment files in round 24", () => {
  const RENAMED_LINE = "npx openapi-typesafe a.yaml --immutable";

  // The class guard: each writer form of `$GITHUB_ENV` and `$GITHUB_OUTPUT` is read by the
  // shared command reader, so the command it writes is renamed where it is written.
  it.each([
    [
      'run: |\n          echo "C<<EOF" >> "$GITHUB_ENV"\n          echo "npx openapi-typescript a.yaml -it" >> "$GITHUB_ENV"\n          echo "EOF" >> "$GITHUB_ENV"',
      "run: $C",
    ],
    ['run: printf \'C=%s\\n\' "npx openapi-typescript a.yaml -it" >> "$GITHUB_ENV"', "run: $C"],
    ['run: echo "C=npx openapi-typescript a.yaml -it" | tee -a "$GITHUB_ENV"', "run: $C"],
    ['run: "{ echo \\"C=npx openapi-typescript a.yaml -it\\"; } >> \\"$GITHUB_ENV\\""', "run: $C"],
  ])("migrateProject renames the command a write gives (%#)", async (write, use) => {
    const { files } = await migrated({ [WORKFLOW]: workflow(write, use) });

    expect(files[WORKFLOW]).toContain(RENAMED_LINE);
    expect(files[WORKFLOW]).not.toContain("openapi-typescript");
  });

  it.each([
    ['run: echo "F=-it" >> "$GITHUB_ENV"', "run: npx openapi-typescript a.yaml $F"],
    ["run: printf 'F=%s\\n' -it >> \"$GITHUB_ENV\"", "run: npx openapi-typescript a.yaml $F"],
  ])("migrateProject gives a step for a flag a write gives (%#)", async (write, use) => {
    const { steps } = await migrated({ [WORKFLOW]: workflow(write, use) });

    expect(steps.length).toBeGreaterThan(0);
  });

  it("migrateProject leaves a write to the step summary as text", async () => {
    const text = workflow(
      'run: echo "NOTE=npx openapi-typescript a.yaml -it" >> "$GITHUB_STEP_SUMMARY"',
    );

    const { files, steps } = await migrated({ [WORKFLOW]: text });

    expect(files[WORKFLOW]).toBe(text);
    expect(steps).toEqual([]);
  });
});
