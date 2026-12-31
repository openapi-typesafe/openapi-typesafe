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
 * What the simplification's tenth review round listed: dotenv files read as dotenv, not shell;
 * `$GITHUB_ENV` written by a script that pnpm, yarn or bun runs; chains read with no count that
 * changes the answer (Docker stages, joined values, PATH writes, called scripts); and `pushd`,
 * an `||` group that exits, `set -e`, `$(cd "$(dirname "$0")" && pwd)`, a Makefile `$(eval …)`
 * line, and a Dockerfile name no stage sets.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const COMMAND = "npx openapi-typescript a.yaml";
const RUN = `${COMMAND} $FLAGS -it`;
const WORKFLOW = ".github/workflows/a.yml";
const WRAPPER = '#!/bin/sh\nexec x "$@"\n';
const range = (count: number, line: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(index)).join("");

/** The report of one file after a migration of the files with the generator installed. */
async function reportOf(files: Readonly<Record<string, string>>, path: string) {
  const fake = new InMemoryProjectFiles({ "package.json": MANIFEST, ...files });
  const dependencies = { files: fake, readers, logger: new RecordingLogger() };
  const result = await migrateProject(
    { ...dependencies, rewriter: new StubCallbackRewriter(), scanner: new QuotedStringScanner() },
    { version: "1.0.0", isWrite: true },
  );
  return { report: result.files.find((file) => file.path === path), text: fake };
}

/** What the migration does in a file: renames, keeps it with a step, or leaves it. */
async function outcomeOf(files: Readonly<Record<string, string>>, path: string) {
  const { report } = await reportOf(files, path);
  if (report === undefined) {
    return "none";
  }
  const isRenamed = report.changes.length > 0;
  return isRenamed && report.manualSteps.length === 0 ? "renamed" : "step";
}

type Case = readonly [string, Readonly<Record<string, string>>, string, string];

const DOTENV_CASES: readonly Case[] = [
  ["an unquoted dotenv command", { ".env": `GEN=${COMMAND} -it\n` }, ".env", "step"],
  ["an unquoted dotenv `#`", { ".env": `GEN=${COMMAND} #x -it\n` }, ".env", "step"],
  ["a backquoted dotenv value", { ".env": "NOTE=`openapi-typescript -it`\n" }, ".env", "step"],
  ["a dotenv apostrophe", { ".env": "GREETING=It's me\n" }, ".env", "none"],
  ["a dotenv value with old flags", { ".env": "OPENAPI_FLAGS=-it\n" }, ".env", "step"],
  [
    "`.envrc`, which direnv runs as shell",
    { ".envrc": `export GEN_CMD="${COMMAND}"\n` },
    ".envrc",
    "renamed",
  ],
  [
    "a sourced dotenv value that both readings read alike",
    { ".env": `GEN_CMD="${COMMAND}"\n`, "gen.sh": ". ./.env\n$GEN_CMD\n" },
    ".env",
    "renamed",
  ],
  [
    "a sourced dotenv value that shell reads as words",
    { ".env": `GEN_CMD=${COMMAND} -it\n`, "gen.sh": ". ./.env\n$GEN_CMD\n" },
    ".env",
    "step",
  ],
];

const runnerWorkflow = (call: string) =>
  [
    "on: push",
    "jobs:",
    "  a:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    `      - run: ${call}`,
    `      - run: ${RUN}`,
    "",
  ].join("\n");
const SETUP_SCRIPTS = JSON.stringify({
  devDependencies: { [GENERATOR_COMMAND]: "7.0.0" },
  scripts: { "setup-env": "echo FLAGS=$X >> $GITHUB_ENV" },
});

const RUNNER_CASES: readonly Case[] = ["pnpm setup-env", "pnpm run setup-env", "yarn setup-env"]
  .concat(["bun run setup-env", "npm run setup-env"])
  .map((call) => [
    `\`${call}\` writing $GITHUB_ENV`,
    { [WORKFLOW]: runnerWorkflow(call), "package.json": SETUP_SCRIPTS },
    WORKFLOW,
    "step",
  ]);

const dockerChain = (count: number) => ({
  Dockerfile: `FROM node AS s0\n${range(
    count,
    (index) => `FROM s${index} AS s${index + 1}\nENV PATH=/app/node_modules/.bin:$PATH\n`,
  )}RUN openapi-typescript a.yaml -it\n`,
});
const joinedValue = (count: number) => ({
  "gen.sh": `${range(count, (index) => `B${index}=--alphabetize\n`)}FLAGS="${range(
    count,
    (index) => `\${B${index}} `,
  )}"\n${RUN}\n`,
});
const pathWrites = (count: number) => ({
  [WORKFLOW]: `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${range(
    count,
    () => '      - run: echo "$HOME/.local/bin" >> $GITHUB_PATH\n',
  )}      - run: openapi-typescript a.yaml -it\n`,
});
const calledScripts = (count: number) => ({
  [WORKFLOW]: `on: push\nenv:\n  FLAGS: --alphabetize\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ./s0.sh\n      - run: ${RUN}\n`,
  ...Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `s${index}.sh`,
      index + 1 < count ? `./s${index + 1}.sh\necho "V${index}=1" >> "$GITHUB_ENV"\n` : "echo\n",
    ]),
  ),
});

const CHAIN_CASES: readonly Case[] = [16, 17]
  .flatMap((count): Case[] => [
    [
      `a chain of ${count} Docker stages that add to PATH`,
      dockerChain(count),
      "Dockerfile",
      "renamed",
    ],
    [`a value that joins ${count} references`, joinedValue(count), "gen.sh", "renamed"],
    [`${count} writes of the same PATH folder`, pathWrites(count), WORKFLOW, "renamed"],
  ])
  .concat(
    [60, 70].map(
      (count): Case => [`${count} called scripts`, calledScripts(count), WORKFLOW, "renamed"],
    ),
  );

const SHELL_CASES: readonly Case[] = [
  [
    "a value joined from references that branches set",
    {
      "gen.sh": `B0=--alphabetize\n[ "$1" ] && B0=--root-types\nFLAGS="\${B0} -x"\n${RUN}\n`,
    },
    "gen.sh",
    "renamed",
  ],
  [
    "`pushd` into a folder with no wrapper",
    {
      "gen.sh": "export PATH=bin:$PATH\npushd sub\nopenapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
    },
    "gen.sh",
    "renamed",
  ],
  [
    "`popd` back to the folder with the wrapper",
    {
      "gen.sh": "export PATH=bin:$PATH\npushd sub\npopd\nopenapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
    },
    "gen.sh",
    "step",
  ],
  [
    "an `||` group that ends with `exit`",
    { "gen.sh": `FLAGS=--alphabetize\n[ -z "$1" ] || { FLAGS=$1; exit 0; }\n${RUN}\n` },
    "gen.sh",
    "renamed",
  ],
  [
    "a branch that ends with `false` under `set -e`",
    { "gen.sh": `set -e\nFLAGS=--alphabetize\nif [ "$1" ]; then FLAGS=$1; false; fi\n${RUN}\n` },
    "gen.sh",
    "renamed",
  ],
  [
    "a branch that ends with `false` after `set +e`",
    {
      "gen.sh": `set -e\nset +e\nFLAGS=--alphabetize\nif [ "$1" ]; then FLAGS=$1; false; fi\n${RUN}\n`,
    },
    "gen.sh",
    "step",
  ],
  [
    '`$(cd "$(dirname "$0")" && pwd)` as the script\'s folder',
    {
      "scripts/b.sh": 'FLAGS=--alphabetize\n. "$(cd "$(dirname "$0")" && pwd)/lib.sh"\ngen\n',
      "scripts/lib.sh": `gen() { ${RUN}; }\n`,
    },
    "scripts/lib.sh",
    "renamed",
  ],
];

const FILE_CASES: readonly Case[] = [
  [
    "a Makefile `$(eval …)` line of its own",
    { Makefile: `$(eval FLAGS := --alphabetize)\ngen:\n\t${COMMAND} $(FLAGS) -it\n` },
    "Makefile",
    "renamed",
  ],
  [
    "a Makefile `$(eval …)` line in a conditional block",
    {
      Makefile: `FLAGS := -it\nifdef X\n$(eval FLAGS := --alphabetize)\nendif\ngen:\n\t${COMMAND} $(FLAGS)\n`,
    },
    "Makefile",
    "step",
  ],
  [
    "a Dockerfile name that only another stage sets",
    { Dockerfile: `FROM node AS a\nENV FLAGS=--alphabetize\nFROM node\nRUN ${RUN}\n` },
    "Dockerfile",
    "renamed",
  ],
  [
    "a Dockerfile `ARG` with no value, which `--build-arg` gives",
    { Dockerfile: `FROM node\nARG FLAGS\nRUN ${RUN}\n` },
    "Dockerfile",
    "step",
  ],
];

describe("value reach of the tenth review round", () => {
  it.each([...DOTENV_CASES, ...RUNNER_CASES, ...CHAIN_CASES, ...SHELL_CASES, ...FILE_CASES])(
    "migrateProject reads %s",
    async (_name, files, path, expected) => {
      const outcome = await outcomeOf(files, path);

      expect(outcome).toBe(expected);
    },
  );

  it("migrateProject keeps an unquoted dotenv value that no shell sources as written", async () => {
    const text = `GEN=${COMMAND} -it\n`;

    const { report, text: files } = await reportOf({ ".env": text }, ".env");

    expect(report?.changes).toEqual([]);
    expect(files.files.get(".env")).toBe(text);
  });
});
