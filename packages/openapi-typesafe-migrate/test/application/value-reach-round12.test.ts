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
 * What the simplification's twelfth review round listed: quotes around matrix and CI values,
 * dynamic matrices, variables glued to text into an old flag, `$GITHUB_ENV` written by a script
 * in another folder or a recipe, sourced files at any depth, Docker images the project builds,
 * direnv's `PATH_add` for recipes and sourced files, and the false blocks of make chains, `dirs
 * -c`, brace lists under `sh` and loops that pass a value round.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const COMMAND = "npx openapi-typescript a.yaml";
const WRAPPER = '#!/bin/sh\nexec x "$@"\n';
const WORKFLOW = ".github/workflows/a.yml";
const SETUP_ENV = JSON.stringify({ scripts: { "setup-env": "echo FLAGS=$X >> $GITHUB_ENV" } });
const SETUP_RECIPE = "setup-env:\n\techo FLAGS=$$X >> $$GITHUB_ENV\n";
/** `${{`, split so that it reads as a GitHub expression, not as a template in a string. */
const OPEN = ["$", "{{"].join("");
/** `${F}`, split for the same reason. */
const BRACED_F = ["$", "{F}"].join("");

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

/** A workflow whose job has the matrix lines and runs the generator with `words`. */
const matrixWorkflow = (matrix: readonly string[], words: string) =>
  ["on: push", "jobs:", "  g:", "    runs-on: ubuntu-latest", "    strategy:"]
    .concat(matrix.map((line) => `      ${line}`))
    .concat(["    steps:", `      - run: ${COMMAND} ${words}`, ""])
    .join("\n");

/** A workflow that sets FLAGS, runs `setup` in a step of its own, then the generator. */
/** `P0 := openapi-typescript`, then `size` variables that each run the one before. */
const programChain = (size: number): string =>
  Array.from({ length: size + 1 }, (_, index) =>
    index === 0 ? "P0 := openapi-typescript\n" : `P${index} := $(P${index - 1})\n`,
  ).join("");

const workflowAfter = (setup: string) =>
  [
    "on: push",
    "env:",
    "  FLAGS: --alphabetize",
    "jobs:",
    "  a:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    `      - ${setup}`,
    `      - run: ${COMMAND} $FLAGS -it`,
    "",
  ].join("\n");

type Case = readonly [string, Readonly<Record<string, string>>, string, string];

const GLUED_CASES: readonly Case[] = [
  ["a set glued to text", { "gen.sh": `F=-i\n${COMMAND} ${BRACED_F}t\n` }, "gen.sh", "step"],
  ["text glued to a set", { "gen.sh": `F=it\n${COMMAND} -$F\n` }, "gen.sh", "step"],
  ["a quoted glued set", { "gen.sh": `F=-i\n${COMMAND} "${BRACED_F}t"\n` }, "gen.sh", "step"],
  ["a glued caller word", { "gen.sh": `${COMMAND} -$1\n` }, "gen.sh", "step"],
  ["a glued set no flag", { "gen.sh": `F=x\n${COMMAND} -$F\n` }, "gen.sh", "renamed"],
  ["a glued make value", { Makefile: `F := -i\ngen:\n\t${COMMAND} $(F)t\n` }, "Makefile", "step"],
  [
    "a glued Docker ENV",
    { Dockerfile: `FROM node\nENV F=-i\nRUN ${COMMAND} ${BRACED_F}t\n` },
    "Dockerfile",
    "step",
  ],
  ["a brace list and an empty tail", { "gen.sh": `V=\n${COMMAND} -{x,it}$V\n` }, "gen.sh", "step"],
  [
    "a loop that glues a flag",
    { "gen.sh": `F=\nfor x in i t; do F="$F$x"; done\n${COMMAND} -$F\n` },
    "gen.sh",
    "step",
  ],
  [
    "a loop that passes a value round",
    { "gen.sh": `A=--alphabetize\nfor i in 1 2; do\n  B=$A\n  A=$B\ndone\n${COMMAND} $A -it\n` },
    "gen.sh",
    "renamed",
  ],
  // `/bin/sh` is bash on macOS, which expands braces in POSIX mode too; dash never does.
  ["a brace list under sh", { "gen.sh": `#!/bin/sh\n${COMMAND} -{x,it}\n` }, "gen.sh", "step"],
  [
    "a brace list under dash",
    { "gen.sh": `#!/bin/dash\n${COMMAND} -{x,it}\n` },
    "gen.sh",
    "renamed",
  ],
];

const MATRIX_CASES: readonly Case[] = [
  [
    "quoted matrix values glued into a flag",
    {
      [WORKFLOW]: matrixWorkflow(
        ["matrix:", "  a: [x, i]", "  b: [t, y]"],
        `"-${OPEN} matrix.a }}${OPEN} matrix.b }}"`,
      ),
    },
    WORKFLOW,
    "step",
  ],
  [
    "a quoted matrix value",
    { [WORKFLOW]: matrixWorkflow(["matrix:", "  f: [-it, x]"], `"${OPEN} matrix.f }}"`) },
    WORKFLOW,
    "step",
  ],
  [
    "a dynamic matrix key",
    {
      [WORKFLOW]: matrixWorkflow(
        ["matrix:", `  f: ${OPEN} fromJSON(needs.p.outputs.flags) }}`],
        `${OPEN} matrix.f }}`,
      ),
    },
    WORKFLOW,
    "step",
  ],
  [
    "a dynamic whole matrix",
    {
      [WORKFLOW]: matrixWorkflow(
        [`matrix: ${OPEN} fromJSON(needs.p.outputs.m) }}`],
        `${OPEN} matrix.f }}`,
      ),
    },
    WORKFLOW,
    "step",
  ],
  [
    "one key read twice, which has one value",
    {
      [WORKFLOW]: matrixWorkflow(
        ["matrix:", "  a: [-i, -k]"],
        // An option neither generator knows, which the argv rule allows: `-i-i.ts` or `-k-k.ts`.
        `${OPEN} matrix.a }}${OPEN} matrix.a }}.ts`,
      ),
    },
    WORKFLOW,
    "renamed",
  ],
  [
    "quoted GitLab matrix values glued into a flag",
    {
      ".gitlab-ci.yml":
        "g:\n  parallel:\n    matrix:\n      - A: [x, i]\n        B: [t, y]\n" +
        `  script:\n    - ${COMMAND} "-$A$B"\n`,
    },
    ".gitlab-ci.yml",
    "step",
  ],
];

const GITHUB_ENV_CASES: readonly Case[] = [
  [
    "a subshell script in another folder",
    {
      "web/package.json": SETUP_ENV,
      [WORKFLOW]: workflowAfter("run: (cd web && npm run setup-env)"),
    },
    WORKFLOW,
    "step",
  ],
  [
    "a make recipe",
    { Makefile: SETUP_RECIPE, [WORKFLOW]: workflowAfter("run: make setup-env") },
    WORKFLOW,
    "step",
  ],
  [
    "a make recipe in another folder",
    { "web/Makefile": SETUP_RECIPE, [WORKFLOW]: workflowAfter("run: make -C web setup-env") },
    WORKFLOW,
    "step",
  ],
  [
    "a workspace runner",
    {
      "packages/web/package.json": SETUP_ENV,
      [WORKFLOW]: workflowAfter("run: npx turbo run setup-env"),
    },
    WORKFLOW,
    "step",
  ],
  [
    "a composite action with a working directory",
    {
      ".github/actions/env/action.yml":
        "runs:\n  using: composite\n  steps:\n    - run: npm run setup-env\n" +
        "      shell: bash\n      working-directory: web\n",
      "web/package.json": SETUP_ENV,
      [WORKFLOW]: workflowAfter("uses: ./.github/actions/env"),
    },
    WORKFLOW,
    "step",
  ],
];

const OTHER_CASES: readonly Case[] = [
  [
    "an image tag the project builds",
    {
      "Dockerfile.base": "FROM node\nENV FLAGS=-it\n",
      Dockerfile: `FROM node:custom\nRUN ${COMMAND} $FLAGS\n`,
      "compose.yaml":
        "services:\n  base:\n    image: node:custom\n    build: { dockerfile: Dockerfile.base }\n",
    },
    "Dockerfile",
    "step",
  ],
  [
    "an official image tag with a variant release",
    { Dockerfile: `FROM node:20-alpine3.19\nRUN ${COMMAND} $FLAGS\n` },
    "Dockerfile",
    "renamed",
  ],
  [
    "PATH_add for a recipe",
    {
      ".envrc": "PATH_add bin\n",
      Makefile: "gen:\n\topenapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
    },
    "Makefile",
    "step",
  ],
  [
    "PATH_add in a file direnv sources",
    {
      ".envrc": "source_env .envrc.local\n",
      ".envrc.local": "PATH_add bin\n",
      "gen.sh": "openapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
    },
    "gen.sh",
    "step",
  ],
  [
    "PATH in a dotenv file direnv loads",
    {
      ".envrc": "dotenv\n",
      ".env": "PATH=bin:/usr/bin\n",
      "gen.sh": "openapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
    },
    "gen.sh",
    "step",
  ],
  [
    "`dirs -c` before `popd`",
    {
      "gen.sh": "export PATH=bin:$PATH\npushd sub\ndirs -c\npopd\nopenapi-typescript a.yaml -it\n",
      "bin/openapi-typescript": WRAPPER,
      "sub/x": "x\n",
    },
    "gen.sh",
    "renamed",
  ],
  [
    "a make chain of `=`",
    { Makefile: `V0 := --alphabetize\nV1 = $(V0)\nV2 = $(V1)\ngen:\n\t${COMMAND} $(V2) -it\n` },
    "Makefile",
    "renamed",
  ],
  [
    "a command after a dotenv comment",
    { ".env": `A=1#; ${COMMAND} -it\n`, "gen.sh": ". ./.env\n" },
    ".env",
    "renamed",
  ],
  [
    "flags in a sourced dotenv entry, stepped at the use only",
    { ".env": "FLAGS=-it\n", "gen.sh": `. ./.env\n${COMMAND} $FLAGS -it\n` },
    ".env",
    "none",
  ],
  [
    "flags in a sourced dotenv entry that no sourcing script uses",
    { ".env": "FLAGS=-it\n", "gen.sh": `. ./.env\n${COMMAND} -it\n` },
    ".env",
    "step",
  ],
  [
    "a make program word 18 variables deep",
    { Makefile: `${programChain(18)}gen:\n\tnpx $(P18) a.yaml -it\n` },
    "Makefile",
    "renamed",
  ],
];

describe("migrateProject and the twelfth review round", () => {
  it.for([...GLUED_CASES, ...MATRIX_CASES, ...GITHUB_ENV_CASES, ...OTHER_CASES])(
    "reads %s",
    async ([, files, path, expected]) => {
      const outcome = await outcomeOf(files, path);

      expect(outcome).toBe(expected);
    },
  );
});
