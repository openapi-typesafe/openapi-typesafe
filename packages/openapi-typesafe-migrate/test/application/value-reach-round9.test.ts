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
 * Where a value reaches a command, as the simplification's ninth review round listed: `$0` in a
 * sourced file, a `cd` before a source or a relative PATH entry, a branch that ends with `exit`,
 * a Makefile PATH for one target, a Dockerfile `ENV PATH` after the `RUN` or in another stage,
 * GitLab `inherit: variables`, `$GITHUB_ENV` written by a package script or a local action, a
 * dotenv file, and a dotenv value that names an earlier one. A known value renames the command;
 * an open one keeps it with a step.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const COMMAND = "npx openapi-typescript a.yaml";
const WRAPPER = '#!/bin/sh\nexec x "$@"\n';
const WORKFLOW = ".github/workflows/a.yml";
const workflow = (...steps: string[]) =>
  [
    "on: push",
    "env:",
    "  FLAGS: --alphabetize",
    "jobs:",
    "  a:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    ...steps,
    `      - run: ${COMMAND} $FLAGS -it`,
    "",
  ].join("\n");

/** What the migration does to the generator in a file: renames it, keeps it, or leaves it. */
async function outcomeOf(files: Readonly<Record<string, string>>, path: string) {
  const fake = new InMemoryProjectFiles({ "package.json": MANIFEST, ...files });
  const dependencies = { files: fake, readers, logger: new RecordingLogger() };
  const result = await migrateProject(
    { ...dependencies, rewriter: new StubCallbackRewriter(), scanner: new QuotedStringScanner() },
    { version: "1.0.0", isWrite: true },
  );
  const report = result.files.find((file) => file.path === path);
  const isRenamed = report?.changes.some((change) => change.kind === "command-renamed") === true;
  if (report === undefined) {
    return "none";
  }
  return isRenamed && report.manualSteps.length === 0 ? "renamed" : "step";
}

type Case = readonly [string, Readonly<Record<string, string>>, string, "renamed" | "step"];

const SOURCED_LIB = `gen() { ${COMMAND} $FLAGS -it; }\n`;
const ROOT_LIB = `gen() { ${COMMAND} $FLAGS; }\nFLAGS=-it\n`;
const DIRNAME_SOURCE = 'FLAGS=--alphabetize\n. "$(dirname "$0")/lib.sh"\ngen\n';

const SHELL_CASES: readonly Case[] = [
  [
    "`$0` in a file another script sources names that script, so the source is open",
    {
      "gen.sh": ". ./scripts/b.sh\n",
      "scripts/b.sh": DIRNAME_SOURCE,
      "scripts/lib.sh": SOURCED_LIB,
      "lib.sh": ROOT_LIB,
    },
    "scripts/lib.sh",
    "step",
  ],
  [
    "`$0` in a script that another runs as a program names the script itself",
    {
      "gen.sh": "bash scripts/b.sh\n",
      "scripts/b.sh": DIRNAME_SOURCE,
      "scripts/lib.sh": SOURCED_LIB,
      "lib.sh": ROOT_LIB,
    },
    "scripts/lib.sh",
    "renamed",
  ],
  [
    'a source after `cd "$(dirname "$0")"` reads the file in the script\'s folder',
    {
      "scripts/gen.sh": 'cd "$(dirname "$0")"\nFLAGS=--alphabetize\n. ./lib.sh\ngen\n',
      "scripts/lib.sh": SOURCED_LIB,
    },
    "scripts/lib.sh",
    "renamed",
  ],
  [
    "a relative PATH entry is read from the folder a later `cd` moves to",
    {
      "gen.sh": `export PATH=bin:$PATH\ncd sub\n${COMMAND.replace("npx ", "")} -it\n`,
      "bin/openapi-typescript": WRAPPER,
      "sub/x": "x\n",
    },
    "gen.sh",
    "renamed",
  ],
  [
    "a PATH set in a branch that ends with `exit` does not reach the code after it",
    {
      "gen.sh":
        'if [ "$1" = x ]; then export PATH=./bin:$PATH; exit 0; fi\nopenapi-typescript a.yaml -it\n',
      "bin/openapi-typescript": WRAPPER,
    },
    "gen.sh",
    "renamed",
  ],
];

const FILE_CASES: readonly Case[] = [
  [
    "a Makefile PATH for another target does not reach the recipe of `gen`",
    {
      Makefile:
        "other: export PATH := ./bin:$(PATH)\nother:\n\t@true\ngen:\n\topenapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
    },
    "Makefile",
    "renamed",
  ],
  [
    "a Dockerfile `ENV PATH` after the `RUN` does not reach it",
    {
      Dockerfile:
        "FROM node\nCOPY bin /app/bin\nRUN openapi-typescript a.yaml -it\nENV PATH=/app/bin:$PATH\n",
      "bin/openapi-typescript": WRAPPER,
    },
    "Dockerfile",
    "renamed",
  ],
  [
    "a Dockerfile `ENV PATH` of a stage this one does not start from does not reach it",
    {
      Dockerfile:
        "FROM node AS tools\nENV PATH=/app/bin:$PATH\nFROM node\nRUN openapi-typescript a.yaml -it\n",
    },
    "Dockerfile",
    "renamed",
  ],
  [
    "GitLab `inherit: variables: false` leaves the top-level FLAGS to the CI settings",
    {
      ".gitlab-ci.yml": `variables:\n  FLAGS: --alphabetize\njob:\n  inherit:\n    variables: false\n  script:\n    - ${COMMAND} $FLAGS -it\n`,
    },
    ".gitlab-ci.yml",
    "step",
  ],
  [
    "GitLab `inherit: variables` that lists other names leaves FLAGS to the CI settings",
    {
      ".gitlab-ci.yml": `variables:\n  FLAGS: --alphabetize\n  OTHER: x\njob:\n  inherit:\n    variables: [OTHER]\n  script:\n    - ${COMMAND} $FLAGS -it\n`,
    },
    ".gitlab-ci.yml",
    "step",
  ],
  [
    "GitLab `inherit: variables` that lists FLAGS keeps its value",
    {
      ".gitlab-ci.yml": `variables:\n  FLAGS: --alphabetize\njob:\n  inherit:\n    variables: [FLAGS]\n  script:\n    - ${COMMAND} $FLAGS -it\n`,
    },
    ".gitlab-ci.yml",
    "renamed",
  ],
];

const ENVIRONMENT_CASES: readonly Case[] = [
  [
    "a package script that `npm run` runs may write any FLAGS to `$GITHUB_ENV`",
    {
      "package.json": JSON.stringify({
        devDependencies: { [GENERATOR_COMMAND]: "7.0.0" },
        scripts: { setup: "echo FLAGS=$X >> $GITHUB_ENV" },
      }),
      [WORKFLOW]: workflow("      - run: npm run setup"),
    },
    WORKFLOW,
    "step",
  ],
  [
    "a local composite action may write any FLAGS to `$GITHUB_ENV`",
    {
      [WORKFLOW]: workflow("      - uses: ./.github/actions/setup"),
      ".github/actions/setup/action.yml":
        'runs:\n  using: composite\n  steps:\n    - run: echo "FLAGS=$X" >> $GITHUB_ENV\n      shell: bash\n',
    },
    WORKFLOW,
    "step",
  ],
  [
    "a local composite action that writes no FLAGS keeps the workflow's",
    {
      [WORKFLOW]: workflow("      - uses: ./.github/actions/setup"),
      ".github/actions/setup/action.yml":
        "runs:\n  using: composite\n  steps:\n    - run: echo hi\n      shell: bash\n",
    },
    WORKFLOW,
    "renamed",
  ],
  [
    "a dotenv file that no shell reads keeps an old name in a value with a step",
    { ".env.local": `GEN_CMD="${COMMAND} -it"\n` },
    ".env.local",
    "step",
  ],
  [
    "a project `.env` value that names an earlier one has that value in Compose",
    {
      "compose.yaml": `services:\n  g:\n    image: node\n    command: ${COMMAND} $FLAGS -it\n`,
      ".env": `BASE=--alphabetize\nFLAGS=\${BASE}\n`,
    },
    "compose.yaml",
    "renamed",
  ],
];

/** More sets of PATH than the old reach cap (128) read, each in a subshell or a guard. */
const MANY = 400;
const lines = (line: (index: number) => string) =>
  Array.from({ length: MANY }, (_, index) => `${line(index)}\n`).join("");

const MANY_SET_CASES: readonly Case[] = [
  [
    "a held name after many subshells that each add to PATH",
    {
      "gen.sh": `GEN=openapi-typescript\n${lines((index) => `( PATH=./d${index}:$PATH; $GEN a.yaml -it )`)}`,
    },
    "gen.sh",
    "renamed",
  ],
  [
    "a held name after many guarded PATH sets of folders that hold no wrapper",
    {
      "gen.sh": `GEN=openapi-typescript\n${lines((index) => `[ -n "$C${index}" ] && PATH=./d${index}:$PATH\n$GEN a.yaml -it`)}`,
    },
    "gen.sh",
    "renamed",
  ],
];

describe("value reach of the ninth review round", () => {
  it.each([...SHELL_CASES, ...FILE_CASES, ...ENVIRONMENT_CASES, ...MANY_SET_CASES])(
    "migrateProject reads %s",
    async (_name, files, path, expected) => {
      const outcome = await outcomeOf(files, path);

      expect(outcome).toBe(expected);
    },
  );

  it("migrateProject reads a Makefile `$(eval FLAGS = -it)` as the flag the recipe keeps", async () => {
    const fake = new InMemoryProjectFiles({
      "package.json": MANIFEST,
      Makefile: `$(eval FLAGS = -it)\ngen:\n\t${COMMAND} $(FLAGS)\n`,
    });

    const result = await migrateProject(
      {
        files: fake,
        readers,
        logger: new RecordingLogger(),
        rewriter: new StubCallbackRewriter(),
        scanner: new QuotedStringScanner(),
      },
      { version: "1.0.0", isWrite: true },
    );

    const steps = result.files.find((file) => file.path === "Makefile")?.manualSteps ?? [];
    expect(steps).toMatchObject([{ keptFlags: ["-it"], blockedBy: "$(FLAGS)" }]);
  });
});
