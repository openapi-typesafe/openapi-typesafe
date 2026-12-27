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
 * What the simplification's eleventh review round listed: `! false` under `set -e`; Docker
 * names that a project or outside base image sets, and `ARG` defaults a build may replace;
 * matrix, brace and reference chains read with no count that changes the answer; scripts that
 * write `$GITHUB_ENV` from another folder; dotenv colon lines, empty keys, heredocs and compose
 * `env_file`; `pushd +N`; direnv's `PATH_add`; and Makefile values that the tool now reads.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const COMMAND = "npx openapi-typescript a.yaml";
const WRAPPER = '#!/bin/sh\nexec x "$@"\n';
const WORKFLOW = ".github/workflows/a.yml";
const DOTENV_READER =
  "require('dotenv').config();\n" +
  "require('child_process').execSync(process.env.GEN_CMD, { stdio: 'inherit' });\n";
const SETUP_ENV = JSON.stringify({ scripts: { "setup-env": "echo FLAGS=$X >> $GITHUB_ENV" } });
const list = (count: number, item: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => item(index));

/** What the migration does in a file: renames, keeps it with a step, or leaves it. */
async function outcomeOf(files: Readonly<Record<string, string>>, path: string) {
  const fake = new InMemoryProjectFiles({ "package.json": MANIFEST, ...files });
  const dependencies = { files: fake, readers, logger: new RecordingLogger() };
  const result = await migrateProject(
    { ...dependencies, rewriter: new StubCallbackRewriter(), scanner: new QuotedStringScanner() },
    { version: "1.0.0", isWrite: true },
  );
  const report = result.files.find((file) => file.path === path);
  if (report === undefined) {
    return "none";
  }
  const isRenamed = report.changes.length > 0;
  return isRenamed && report.manualSteps.length === 0 ? "renamed" : "step";
}

/** A workflow that sets FLAGS, runs `setup` in a step of its own, then the generator. */
const workflowAfter = (setup: string, stepOptions = "", defaults = "") =>
  [
    "on: push",
    "env:",
    "  FLAGS: --alphabetize",
    defaults,
    "jobs:",
    "  a:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    `      - run: ${setup}`,
    stepOptions,
    `      - run: ${COMMAND} $FLAGS -it`,
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");

type Case = readonly [string, Readonly<Record<string, string>>, string, string];

const SHELL_CASES: readonly Case[] = [
  [
    "`! false` under `set -e`, which does not exit",
    {
      "gen.sh":
        'set -e\nFLAGS=--alphabetize\nif [ "$1" ]; then FLAGS=$1; ! false; fi\n' +
        `${COMMAND} $FLAGS -it\n`,
    },
    "gen.sh",
    "step",
  ],
  [
    "a brace list that spells an old flag",
    { "gen.sh": `${COMMAND} -{${list(9, (index) => `x${index}`).join(",")},it}\n` },
    "gen.sh",
    "step",
  ],
  [
    "a reference chain longer than any bound",
    {
      "gen.sh": [
        "V0=--alphabetize\n",
        ...list(16, (index) => `V${index + 1}=$V${index}\n`),
        `${COMMAND} -it $V16\n`,
      ].join(""),
    },
    "gen.sh",
    "renamed",
  ],
  [
    "`pushd +1`, which goes back to the folder of a wrapper",
    {
      "gen.sh": "export PATH=bin:$PATH\npushd sub\npushd +1\nopenapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
      "sub/x": "x\n",
    },
    "gen.sh",
    "step",
  ],
  [
    "direnv's `PATH_add` of a folder with a wrapper",
    {
      ".envrc": "PATH_add bin\n",
      "bin/openapi-typescript": WRAPPER,
      "gen.sh": "openapi-typescript a.yaml -it\n",
    },
    "gen.sh",
    "step",
  ],
];

const MATRIX_CASES: readonly Case[] = [
  [
    "matrix values that glue an old flag past the enumeration bound",
    {
      [WORKFLOW]: [
        "on: push",
        "jobs:",
        "  g:",
        "    runs-on: ubuntu-latest",
        "    strategy:",
        "      matrix:",
        `        a: [${list(6, (index) => `x${index}`).join(", ")}, i]`,
        `        b: [t, ${list(8, (index) => `y${index}`).join(", ")}]`,
        "    steps:",
        `      - run: ${COMMAND} -\${{ matrix.a }}\${{ matrix.b }}`,
        "",
      ].join("\n"),
    },
    WORKFLOW,
    "step",
  ],
];

const DOCKER_CASES: readonly Case[] = [
  [
    "a name that a project base image sets",
    {
      "Dockerfile.base": "FROM node\nENV FLAGS=-it\n",
      Dockerfile: `FROM myorg/base\nRUN ${COMMAND} $FLAGS\n`,
      "compose.yaml":
        "services:\n  base:\n    image: myorg/base\n    build:\n      context: .\n" +
        "      dockerfile: Dockerfile.base\n  g:\n    build: .\n",
    },
    "Dockerfile",
    "step",
  ],
  [
    "a name no stage sets over an outside image",
    { Dockerfile: `FROM myorg/base\nRUN ${COMMAND} $FLAGS -it\n` },
    "Dockerfile",
    "step",
  ],
  [
    "a name no stage sets over a known image",
    { Dockerfile: `FROM node\nRUN ${COMMAND} $FLAGS -it\n` },
    "Dockerfile",
    "renamed",
  ],
  [
    "an `ARG` default that compose `args` replace",
    {
      Dockerfile: `FROM node\nARG FLAGS=--alphabetize\nRUN ${COMMAND} $FLAGS -it\n`,
      "compose.yaml":
        "services:\n  g:\n    build:\n      context: .\n      args:\n        FLAGS: -it\n",
    },
    "Dockerfile",
    "step",
  ],
  [
    "a global `ARG` that no stage declares",
    { Dockerfile: `ARG FLAGS=-it\nFROM node\nRUN ${COMMAND} $FLAGS\n` },
    "Dockerfile",
    "renamed",
  ],
];

const GITHUB_ENV_CASES: readonly Case[] = [
  [
    "a package script run in a `working-directory`",
    {
      "web/package.json": SETUP_ENV,
      [WORKFLOW]: workflowAfter("pnpm setup-env", "        working-directory: web"),
    },
    WORKFLOW,
    "step",
  ],
  [
    "a package script run after `cd`",
    { "web/package.json": SETUP_ENV, [WORKFLOW]: workflowAfter("cd web && pnpm setup-env") },
    WORKFLOW,
    "step",
  ],
  [
    "a package script of `npm --prefix`",
    { "pkg/package.json": SETUP_ENV, [WORKFLOW]: workflowAfter("npm --prefix pkg run setup-env") },
    WORKFLOW,
    "step",
  ],
  [
    "a package script under `defaults.run.working-directory`",
    {
      "web/package.json": SETUP_ENV,
      [WORKFLOW]: workflowAfter(
        "pnpm setup-env",
        "",
        "defaults:\n  run:\n    working-directory: web",
      ),
    },
    WORKFLOW,
    "step",
  ],
];

const DOTENV_CASES: readonly Case[] = [
  [
    "a dotenv `KEY: value` line",
    { ".env": `GEN_CMD: ${COMMAND} -it\n`, "gen.js": DOTENV_READER },
    ".env",
    "step",
  ],
  [
    "an empty key that does not hide the lines after it",
    { ".env": `='\nGEN_CMD=${COMMAND} -it\n'\n`, "gen.js": DOTENV_READER },
    ".env",
    "step",
  ],
  [
    "a sourced value whose `#` ends the shell's command",
    { ".env": `GEN=${COMMAND}#x -it\n`, "gen.sh": "set -a\n. ./.env\nset +a\n" },
    ".env",
    "step",
  ],
  [
    "a sourced heredoc that only dotenv reads as an entry",
    { ".env": `cat <<EOF\nGEN='${COMMAND} -it'\nEOF\n`, "gen.sh": ". ./.env\n" },
    ".env",
    "step",
  ],
  [
    "a compose `env_file` with another name",
    {
      "config/app.env": `GEN_CMD=${COMMAND} -it\n`,
      "compose.yaml":
        "services:\n  g:\n    image: node\n    env_file: ./config/app.env\n" +
        "    command: sh -c '$$GEN_CMD'\n",
    },
    "config/app.env",
    "step",
  ],
];

const MAKE_CASES: readonly Case[] = [
  [
    "two eval calls on one line, read in order",
    {
      Makefile:
        "FLAGS := -it\n$(eval FLAGS := -it) $(eval FLAGS := --alphabetize)\n" +
        `gen:\n\t${COMMAND} $(FLAGS) -it\n`,
    },
    "Makefile",
    "renamed",
  ],
  [
    "a target value expanded before a later eval",
    {
      Makefile:
        "FLAGS := --alphabetize\ngen: FLAGS2 := $(FLAGS)\n" +
        `gen:\n\t${COMMAND} $(FLAGS2) -it\n$(eval FLAGS := -it)\n`,
    },
    "Makefile",
    "renamed",
  ],
  [
    "a recursive target value that a later eval changes",
    {
      Makefile:
        "FLAGS := --alphabetize\ngen: FLAGS2 = $(FLAGS)\n" +
        `gen:\n\t${COMMAND} $(FLAGS2) -it\n$(eval FLAGS := -it)\n`,
    },
    "Makefile",
    "step",
  ],
  [
    "a value whose reference holds an old flag",
    { Makefile: `FLAGS := -it\nFLAGS2 := $(FLAGS)\ngen:\n\t${COMMAND} $(FLAGS2)\n` },
    "Makefile",
    "step",
  ],
  [
    "a glued program word whose known text is no generator",
    { Makefile: "MV := %mv%\ngen:\n\tnpx $(strip $(MV))openapi_typescript@1 a.yaml -it\n" },
    "Makefile",
    "none",
  ],
];

describe("migrateProject and the eleventh review round", () => {
  it.for([
    ...SHELL_CASES,
    ...MATRIX_CASES,
    ...DOCKER_CASES,
    ...GITHUB_ENV_CASES,
    ...DOTENV_CASES,
    ...MAKE_CASES,
  ])("reads %s", async ([, files, path, expected]) => {
    const outcome = await outcomeOf(files, path);

    expect(outcome).toBe(expected);
  });
});
