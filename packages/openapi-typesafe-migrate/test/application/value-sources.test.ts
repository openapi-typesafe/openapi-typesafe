import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { GENERATOR_COMMAND } from "../../src/domain/package-names.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * Where the values of a command's variables come from, as the simplification's tenth review
 * round listed: Compose interpolation and image `ENV`, a workflow's `$GITHUB_ENV` and step `env`,
 * GitLab `inherit`, CI commands and dynamic paths that source a file, a value that joins other
 * names, and a value no shell uses. A known new value renames the command; an open one keeps
 * it with a step.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const COMMAND = "npx openapi-typescript a.yaml";
const WORKFLOW = ".github/workflows/a.yml";
const steps = (...lines: string[]) =>
  ["on: push", "jobs:", "  a:", "    runs-on: ubuntu-latest", "    steps:", ...lines, ""].join(
    "\n",
  );
const service = (...lines: string[]) => ["services:", "  g:", ...lines, ""].join("\n");

/** Whether the migration renames the generator in a file, or keeps it with a step. */
async function outcomeOf(files: Readonly<Record<string, string>>, path: string) {
  const fake = new InMemoryProjectFiles({ "package.json": MANIFEST, ...files });
  const dependencies = { files: fake, readers, logger: new RecordingLogger() };
  const result = await migrateProject(
    { ...dependencies, rewriter: new StubCallbackRewriter(), scanner: new QuotedStringScanner() },
    { version: "1.0.0", isWrite: true },
  );
  const report = result.files.find((file) => file.path === path);
  const isRenamed = report?.changes.some((change) => change.kind === "command-renamed") === true;
  return isRenamed && report?.manualSteps.length === 0 ? "renamed" : "step";
}

type Case = readonly [string, Readonly<Record<string, string>>, string, "renamed" | "step"];

const CASES: readonly Case[] = [
  [
    "a Compose `$FLAGS`, which Compose fills from the host and not from env_file",
    {
      "compose.yaml": service(
        "    image: node",
        "    env_file: app.env",
        `    command: ${COMMAND} $FLAGS -it`,
      ),
      "app.env": "FLAGS=--alphabetize\n",
    },
    "compose.yaml",
    "step",
  ],
  [
    "a Compose `$FLAGS` that the project `.env` gives",
    {
      "compose.yaml": service("    image: node", `    command: ${COMMAND} $FLAGS -it`),
      ".env": "FLAGS=--alphabetize\n",
    },
    "compose.yaml",
    "renamed",
  ],
  [
    "a Compose `$$FLAGS` that the built image's ENV gives",
    {
      "compose.yaml": service("    build: .", `    command: ${COMMAND} $$FLAGS -it`),
      Dockerfile: "FROM node\nENV FLAGS=--alphabetize\n",
    },
    "compose.yaml",
    "renamed",
  ],
  [
    "a Compose `$$FLAGS` with a quoted env_file value and a comment",
    {
      "compose.yaml": service(
        "    image: node",
        "    env_file: app.env",
        `    command: ${COMMAND} $$FLAGS -it`,
      ),
      "app.env": 'FLAGS="--alphabetize" # c\n',
    },
    "compose.yaml",
    "renamed",
  ],
  [
    "a step env that wins over a `$GITHUB_ENV` write",
    {
      [WORKFLOW]: steps(
        '      - run: echo "FLAGS=$X" >> $GITHUB_ENV',
        `      - run: ${COMMAND} $FLAGS -it`,
        "        env:",
        "          FLAGS: --alphabetize",
      ),
    },
    WORKFLOW,
    "renamed",
  ],
  [
    "a literal `$GITHUB_ENV` write",
    {
      [WORKFLOW]: steps(
        '      - run: echo "FLAGS=--alphabetize" >> $GITHUB_ENV',
        `      - run: ${COMMAND} $FLAGS -it`,
      ),
    },
    WORKFLOW,
    "renamed",
  ],
  [
    "a project script that writes an open value to `$GITHUB_ENV`",
    {
      [WORKFLOW]: steps("      - run: ./setup.sh", `      - run: ${COMMAND} $FLAGS -it`),
      "setup.sh": 'echo "FLAGS=$X" >> "$GITHUB_ENV"\n',
    },
    WORKFLOW,
    "step",
  ],
  [
    "a GitLab job that inherits no default before_script",
    {
      ".gitlab-ci.yml": [
        "variables:",
        "  FLAGS: --alphabetize",
        "default:",
        "  before_script:",
        "    - FLAGS=$EXTRA",
        "job:",
        "  inherit:",
        "    default: false",
        "  script:",
        `    - ${COMMAND} $FLAGS -it`,
        "",
      ].join("\n"),
    },
    ".gitlab-ci.yml",
    "renamed",
  ],
  [
    "a function whose only caller is a CI step with a known env",
    {
      "lib.sh": `gen() { ${COMMAND} $FLAGS -it; }\n`,
      [WORKFLOW]: steps(
        "      - run: . ./lib.sh && gen",
        "        env:",
        "          FLAGS: --alphabetize",
      ),
    },
    "lib.sh",
    "renamed",
  ],
  [
    "a function that a README names and a script sources by its own folder",
    {
      "lib.sh": `gen() { ${COMMAND} $FLAGS -it; }\n`,
      "gen.sh": 'FLAGS=--alphabetize\n. "$(dirname "$0")/lib.sh"\ngen\n',
      "README.md": "Run `. ./lib.sh && gen`.\n",
    },
    "lib.sh",
    "renamed",
  ],
  [
    "a value that joins a known name with text",
    {
      "gen.sh": `. ./.env\n${COMMAND} $FLAGS -it\n`,
      ".env": `BASE=--alphabetize\nFLAGS="\${BASE} --redocly r.yaml"\n`,
    },
    "gen.sh",
    "renamed",
  ],
  [
    "a command value of a sourced file that no shell uses",
    {
      "gen.sh": `. ./.env.local\n${COMMAND} -it\n`,
      ".env.local": `GEN_CMD="${COMMAND} -it"\n`,
    },
    ".env.local",
    "step",
  ],
  [
    "a command value of a sourced file that the sourcer exports",
    {
      "gen.sh": `set -a\n. ./.env.local\nnode run.js\n`,
      ".env.local": `GEN_CMD="${COMMAND} -it"\n`,
    },
    ".env.local",
    "renamed",
  ],
];

/** A project wrapper that the PATH may run for the generator's name. */
const WRAPPER = { "bin/openapi-typescript": '#!/bin/sh\nexec x "$@"\n' };
const BARE = "openapi-typescript a.yaml -it";

/** The PATH rule by order and scope: only a change that reaches the use counts. */
const PATH_CASES: readonly Case[] = [
  [
    "a PATH export after the use",
    { "gen.sh": `${BARE}\nexport PATH=./bin:$PATH\n` },
    "gen.sh",
    "renamed",
  ],
  [
    "a PATH export in a subshell",
    { "gen.sh": `( export PATH=./bin:$PATH; echo hi )\n${BARE}\n` },
    "gen.sh",
    "renamed",
  ],
  [
    "a PATH set in a function that is never called",
    { "gen.sh": "GEN=openapi-typescript\nsetpath() { PATH=./bin:$PATH; }\n$GEN a.yaml -it\n" },
    "gen.sh",
    "renamed",
  ],
  [
    "a local PATH in a called function",
    {
      "gen.sh":
        "GEN=openapi-typescript\nf() { local PATH=./bin:$PATH; true; }\nf\n$GEN a.yaml -it\n",
    },
    "gen.sh",
    "renamed",
  ],
  [
    "a make `export PATH :=` that reaches the recipe",
    { Makefile: `export PATH := ./bin:$(PATH)\ngen:\n\t${BARE}\n` },
    "Makefile",
    "step",
  ],
  [
    "a make `PATH :=` that reaches the recipe through `$(GEN)`",
    { Makefile: `PATH := ./bin:$(PATH)\nGEN = openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n` },
    "Makefile",
    "step",
  ],
];

describe("where the values of a command's variables come from", () => {
  it.for(CASES)("%s", async ([, files, path, expected]) => {
    expect(await outcomeOf(files, path)).toBe(expected);
  });

  it.for(PATH_CASES)("%s", async ([, files, path, expected]) => {
    expect(await outcomeOf({ ...WRAPPER, ...files }, path)).toBe(expected);
  });
});
