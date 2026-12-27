import { afterAll, describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { documentStrings } from "../../src/domain/config-documents.js";
import {
  DEFAULT_YAML_FILE,
  GITLAB_CI_FILE,
  type YamlCommandFile,
} from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";
import { argvRunner, renamedArgument } from "../support/shell-argv.js";

/**
 * The command values of a CI job that share a shell, as the seventh review round of the
 * simplification asked: GitLab runs a job's `before_script` and `script` items in one shell,
 * and a GitHub Actions step passes names to the later steps through `$GITHUB_ENV`. Bash 5 runs
 * the items as the CI runner does, and the generator's argv is compared.
 */

const USE = "npx openapi-typescript a.yaml $FLAGS";
const FILES = { "flag.txt": "-it\n" };
/** What the CI file's own `variables` / `env` give the shell, and an outside name. */
const ENVIRONMENT = { FLAGS: "--alphabetize", EXTRA: "-it" };

const yaml = createYamlTextReader();
const migrate = (text: string, kind: YamlCommandFile) => {
  const read = yaml.read(text);
  const strings = read.kind === "read" ? documentStrings(read.documents) : [];
  return migrateYamlCommands(text, "ci.yml", strings, kind);
};

/** The items of the `before_script` and `script` lists of a GitLab file, in text order. */
function gitlabShell(text: string): string {
  const items: string[] = [];
  let isShared = false;
  for (const line of text.split("\n")) {
    const key = /^\s*([a-z_]+):\s*$/.exec(line)?.[1];
    isShared = key === undefined ? isShared : key === "before_script" || key === "script";
    const item = /^\s+- (.*)$/.exec(line)?.[1];
    if (isShared && item !== undefined) {
      items.push(item);
    }
  }
  return `${items.join("\n")}\n`;
}

/** The `run` steps of a GitHub job, each in its own shell, `$GITHUB_ENV` read between them. */
function githubShell(text: string): string {
  const steps = [...text.matchAll(/- run: (.*)$/gm)].map((match) => match[1] ?? "");
  const load = 'while IFS= read -r line; do export "$line"; done < gh.env\n';
  return `: > gh.env\nexport GITHUB_ENV=gh.env\n${steps.map((step) => `(${step})\n${load}`).join("")}`;
}

const gitlab = (jobs: string) => `variables:\n  FLAGS: --alphabetize\n${jobs}`;
const job = (before: string, script = USE) =>
  gitlab(`job:\n  before_script:\n    - ${before}\n  script:\n    - ${script} -it\n`);
const github = (first: string) =>
  "on: push\nenv:\n  FLAGS: --alphabetize\njobs:\n  a:\n    runs-on: ubuntu-latest\n" +
  `    steps:\n      - run: ${first}\n      - run: ${USE} -it\n`;

interface JobCase {
  readonly name: string;
  readonly text: string;
}

const GITLAB_KNOWN: readonly JobCase[] = [
  { name: "a before_script that sets a new flag", text: job("FLAGS=--alphabetize") },
  { name: "a before_script that sets another name", text: job("OTHER=-it") },
  {
    name: "an earlier script item that sets a new flag",
    text: gitlab(`job:\n  script:\n    - FLAGS=--alphabetize\n    - ${USE} -it\n`),
  },
  {
    name: "a default before_script that sets a new flag",
    text: gitlab(
      `default:\n  before_script:\n    - FLAGS=--alphabetize\njob:\n  script:\n    - ${USE} -it\n`,
    ),
  },
];

const GITLAB_OPEN: readonly JobCase[] = [
  { name: "a before_script that sets the name from outside", text: job("FLAGS=$EXTRA") },
  { name: "a before_script that reads the name", text: job("read FLAGS < flag.txt") },
  {
    name: "an earlier script item that reads the name",
    text: gitlab(`job:\n  script:\n    - read FLAGS < flag.txt\n    - ${USE} -it\n`),
  },
  {
    name: "a default before_script that sets the name from outside",
    text: gitlab(
      `default:\n  before_script:\n    - FLAGS=$EXTRA\njob:\n  script:\n    - ${USE} -it\n`,
    ),
  },
  {
    name: "an extended job's before_script that sets the name from outside",
    text: gitlab(
      `.base:\n  before_script:\n    - FLAGS=$EXTRA\njob:\n  extends: .base\n  script:\n    - ${USE} -it\n`,
    ),
  },
];

const GITHUB_KNOWN: readonly JobCase[] = [
  {
    name: "a step that writes a new flag",
    text: github("echo FLAGS=--alphabetize >> $GITHUB_ENV"),
  },
  { name: "a step that writes another name", text: github('echo "OTHER=-it" >> "$GITHUB_ENV"') },
];

const GITHUB_OPEN: readonly JobCase[] = [
  {
    name: "a step that writes the name from outside",
    text: github('echo "FLAGS=$EXTRA" >> $GITHUB_ENV'),
  },
  { name: "a step that copies a file there", text: github("cat flag.env >> $GITHUB_ENV") },
  {
    name: "a step that writes it through tee",
    text: github("echo FLAGS=-it | tee -a $GITHUB_ENV"),
  },
  {
    name: "a step that writes it with printf",
    text: github("printf 'FLAGS=-it\\n' >> $GITHUB_ENV"),
  },
];

const BLOCKED = [expect.objectContaining({ kind: "old-name-in-command", blockedBy: "$FLAGS" })];

describe("the command values of a CI job that share a shell, against bash 5", () => {
  const runner =
    BASH5 === undefined ? undefined : argvRunner(BASH5, { ...FILES, "flag.env": "FLAGS=-it\n" });
  afterAll(() => runner?.close());
  const argvOf = (shell: string) => runner?.run(shell, { environment: ENVIRONMENT }) ?? [];
  const kinds = [
    { kind: GITLAB_CI_FILE, shellOf: gitlabShell, known: GITLAB_KNOWN, open: GITLAB_OPEN },
    { kind: DEFAULT_YAML_FILE, shellOf: githubShell, known: GITHUB_KNOWN, open: GITHUB_OPEN },
  ];

  for (const { kind, shellOf, known, open } of kinds) {
    it.for(known)("$name renames, and bash runs the renamed argv", (each, context) => {
      bash5For(context);
      const before = argvOf(shellOf(each.text));

      const migrated = migrate(each.text, kind);

      expect(migrated.manualSteps).toEqual([]);
      expect(argvOf(shellOf(migrated.text))).toEqual(before.map(renamedArgument));
    });

    it.for(open)("$name may give the generator an old flag", (each, context) => {
      bash5For(context);

      expect(argvOf(shellOf(each.text))).toContain("-it");
    });

    it.each(open)("$name blocks the rename with a step", (each) => {
      const migrated = migrate(each.text, kind);

      expect(migrated.changes).toEqual([]);
      expect(migrated.manualSteps).toEqual(BLOCKED);
    });
  }
});

describe("the shells of GitLab jobs the tool cannot see whole", () => {
  it.each([
    [
      "extends a job of another file",
      gitlab(`job:\n  extends: .remote\n  script:\n    - ${USE} -it\n`),
    ],
    [
      "needs a job with a dotenv report",
      gitlab(
        "prep:\n  script: [echo FLAGS=$X > b.env]\n  artifacts:\n    reports:\n      dotenv: b.env\n" +
          `job:\n  needs: [prep]\n  script:\n    - ${USE} -it\n`,
      ),
    ],
    [
      "follows a job with a dotenv report in an earlier stage",
      gitlab(
        "prep:\n  script: [echo FLAGS=$X > b.env]\n  artifacts:\n    reports:\n      dotenv: b.env\n" +
          `job:\n  script:\n    - ${USE} -it\n`,
      ),
    ],
  ])("migrateYamlCommands blocks a job that %s", (_, text) => {
    const migrated = migrate(text, GITLAB_CI_FILE);

    expect(migrated.changes).toEqual([]);
    expect(migrated.manualSteps).toEqual(BLOCKED);
  });

  it.each([
    [
      "an after_script item",
      `job:\n  script:\n    - ${USE} -it\n  after_script:\n    - FLAGS=$EXTRA\n`,
    ],
    [
      "a job that needs no dotenv job",
      "prep:\n  script: [echo FLAGS=$X > b.env]\n  artifacts:\n    reports:\n      dotenv: b.env\n" +
        `other:\n  script: [echo]\njob:\n  needs: [other]\n  script:\n    - ${USE} -it\n`,
    ],
  ])("migrateYamlCommands renames when the set is in %s", (_, jobs) => {
    const migrated = migrate(gitlab(jobs), GITLAB_CI_FILE);

    expect(migrated.manualSteps).toEqual([]);
    expect(migrated.changes).toHaveLength(2);
  });

  it("migrateYamlCommands blocks an after_script item after one that sets the name", () => {
    const text = gitlab(
      `job:\n  script: [echo]\n  after_script:\n    - FLAGS=$EXTRA\n    - ${USE} -it\n`,
    );

    expect(migrate(text, GITLAB_CI_FILE).manualSteps).toEqual(BLOCKED);
  });

  it("migrateYamlCommands keeps a write to $GITHUB_ENV in its own job", () => {
    const text =
      "on: push\nenv:\n  FLAGS: --alphabetize\njobs:\n  a:\n    steps:\n" +
      '      - run: echo "FLAGS=$EXTRA" >> $GITHUB_ENV\n' +
      `  b:\n    steps:\n      - run: ${USE} -it\n`;

    expect(migrate(text, DEFAULT_YAML_FILE).manualSteps).toEqual([]);
  });
});
