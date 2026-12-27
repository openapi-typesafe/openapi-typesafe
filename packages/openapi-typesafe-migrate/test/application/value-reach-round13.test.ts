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
 * What the simplification's thirteenth review round listed: make values pasted through a chain
 * of references of any depth, make function calls that give one of their arguments, and values
 * that make takes from the environment before the file sets them.
 */

const readers = { json: createJsonTextReader(), yaml: createYamlTextReader() };
const MANIFEST = JSON.stringify({ devDependencies: { [GENERATOR_COMMAND]: "7.0.0" } });
const COMMAND = "npx openapi-typescript a.yaml";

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

/** `V0 = <first>`, then `size` variables that each reference the one before. */
const valueChain = (first: string, size: number): string =>
  Array.from({ length: size + 1 }, (_, index) =>
    index === 0 ? `V0 = ${first}\n` : `V${index} = $(V${index - 1})\n`,
  ).join("");

const WORKFLOW = ".github/workflows/a.yml";

/** A workflow that sets FLAGS, runs `setup` in a step of its own, then the generator. */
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

const PASTE_CASES: readonly Case[] = [
  [
    "a program reached through a reference, with flags at the use",
    { Makefile: `${valueChain("cd . && npx openapi-typescript", 1)}gen:\n\t$(V1) a.yaml -it\n` },
    "Makefile",
    "renamed",
  ],
  [
    "shell syntax one reference away",
    { Makefile: `${valueChain("--alphabetize; true", 1)}gen:\n\t${COMMAND} -it $(V1)\n` },
    "Makefile",
    "renamed",
  ],
  [
    "shell syntax fifteen references away",
    { Makefile: `${valueChain("--alphabetize; true", 15)}gen:\n\t${COMMAND} -it $(V15)\n` },
    "Makefile",
    "renamed",
  ],
  [
    "an old flag seventeen references away",
    { Makefile: `${valueChain("-it; true", 17)}gen:\n\t${COMMAND} $(V17)\n` },
    "Makefile",
    "renamed",
  ],
];

const CALL_CASES: readonly Case[] = [
  [
    "a value of `$(if …)` that gives a new flag or nothing",
    { Makefile: `FLAGS := $(if x,--alphabetize)\ngen:\n\t${COMMAND} $(FLAGS) -it\n` },
    "Makefile",
    "renamed",
  ],
  [
    "a recursive value of `$(or …)`",
    { Makefile: `FLAGS = $(or ,--alphabetize)\ngen:\n\t${COMMAND} $(FLAGS) -it\n` },
    "Makefile",
    "renamed",
  ],
  [
    "a value of `$(if …)` that may give an old flag",
    { Makefile: `FLAGS := $(if x,-it)\ngen:\n\t${COMMAND} $(FLAGS)\n` },
    "Makefile",
    "step",
  ],
  [
    "a call glued to text into an old flag",
    { Makefile: `FLAGS := $(if x,-i)t\ngen:\n\t${COMMAND} $(FLAGS)\n` },
    "Makefile",
    "step",
  ],
];

/** make reads `X` from the environment until the file sets it (checked with GNU make). */
const ENVIRONMENT_CASES: readonly Case[] = [
  [
    "an evaluated value of a name set later",
    {
      Makefile: `FLAGS := --alphabetize\n$(eval FLAGS := $$(X))\nX := -it\ngen:\n\t${COMMAND} $(FLAGS)\n`,
    },
    "Makefile",
    "step",
  ],
  [
    "a simple value of a name set later",
    { Makefile: `FLAGS := $(X)\nX := -it\ngen:\n\t${COMMAND} $(FLAGS)\n` },
    "Makefile",
    "step",
  ],
];

const SOURCING = `. ./b.sh\n${COMMAND} $FLAGS -it\n`;
const CYCLE_A = 'FLAGS=--alphabetize\n[ -n "$X" ] || . ./b.sh\n';

const SOURCE_CASES: readonly Case[] = [
  [
    "a cycle of sources behind a guard",
    { "gen.sh": `. ./a.sh\n${COMMAND} $FLAGS -it\n`, "a.sh": CYCLE_A, "b.sh": "X=1\n. ./a.sh\n" },
    "gen.sh",
    "renamed",
  ],
  [
    "a cycle of sources that sets an old flag after the inner source",
    {
      "gen.sh": `. ./a.sh\n${COMMAND} $FLAGS -it\n`,
      "a.sh": CYCLE_A,
      "b.sh": "X=1\n. ./a.sh\nFLAGS=-it\n",
    },
    "gen.sh",
    "step",
  ],
  [
    "a cycle whose value grows each time round",
    {
      "gen.sh": `. ./a.sh\n${COMMAND} $FLAGS\n`,
      "a.sh": 'FLAGS="$FLAGS -x"\n[ -n "$X" ] || . ./b.sh\n',
      "b.sh": "X=1\n. ./a.sh\n",
    },
    "gen.sh",
    "step",
  ],
  [
    "a sourced file that returns before an old flag",
    { "gen.sh": SOURCING, "b.sh": "FLAGS=--alphabetize\nreturn 0\nFLAGS=-it\n" },
    "gen.sh",
    "renamed",
  ],
  [
    "a sourced file that may return before an old flag",
    { "gen.sh": SOURCING, "b.sh": 'FLAGS=--alphabetize\n[ -n "$Y" ] && return 0\nFLAGS=-it\n' },
    "gen.sh",
    "step",
  ],
  [
    "a sourced file that returns with an old flag",
    {
      "gen.sh": SOURCING,
      "b.sh": 'FLAGS=--alphabetize\nif [ -n "$Y" ]; then FLAGS=-it; return 0; fi\n',
    },
    "gen.sh",
    "step",
  ],
  [
    "a `return` of a function in a sourced file",
    { "gen.sh": SOURCING, "b.sh": "FLAGS=--alphabetize\nf() { return 0; }\nf\nFLAGS=-it\n" },
    "gen.sh",
    "step",
  ],
];

const ACTION_CASES: readonly Case[] = [
  ["a remote action", { [WORKFLOW]: workflowAfter("uses: acme/setup-env@v1") }, WORKFLOW, "step"],
  ["a checkout", { [WORKFLOW]: workflowAfter("uses: actions/checkout@v4") }, WORKFLOW, "renamed"],
];

const ENV_RECIPE = "env:\n\techo FLAGS=$$X >> $$GITHUB_ENV\n";
const QUIET_RECIPE = "build:\n\techo hi\n";
const WEB_BUILD = JSON.stringify({ name: "web", scripts: { build: "echo hi" } });

/** A case of a workflow whose first step is `run: <command>`, with the project's `files`. */
const runCase = (
  name: string,
  command: string,
  files: Readonly<Record<string, string>>,
  expected: string,
): Case => [name, { ...files, [WORKFLOW]: workflowAfter(`run: ${command}`) }, WORKFLOW, expected];

const RUN_CASES: readonly Case[] = [
  runCase("a make goal that writes nothing", "make build", { Makefile: QUIET_RECIPE }, "renamed"),
  runCase("make's default goal", "make", { Makefile: QUIET_RECIPE }, "renamed"),
  runCase("make without a Makefile", "make build", {}, "renamed"),
  runCase("another target", "make build", { Makefile: ENV_RECIPE + QUIET_RECIPE }, "renamed"),
  runCase("a default goal that writes", "make", { Makefile: ENV_RECIPE + QUIET_RECIPE }, "step"),
  runCase("a prerequisite", "make build", { Makefile: `build: env\n${ENV_RECIPE}` }, "step"),
  runCase(
    "a recipe with a make variable",
    "make build",
    { Makefile: "W = >> $$GITHUB_ENV\nbuild:\n\techo FLAGS=$$X $(W)\n" },
    "step",
  ),
  runCase(
    "a sub-make",
    "make build",
    { Makefile: "build:\n\t$(MAKE) -C web env\n", "web/Makefile": ENV_RECIPE },
    "step",
  ),
  runCase(
    "a pattern rule",
    "make build",
    { Makefile: "%.x:\n\techo FLAGS=$$X >> $$GITHUB_ENV\nbuild: a.x\n" },
    "step",
  ),
  runCase("another Makefile", "make -f other.mk build", { Makefile: QUIET_RECIPE }, "step"),
  runCase(
    "a turbo task that writes nothing",
    "npx turbo run build",
    { "turbo.json": "{}", "packages/web/package.json": WEB_BUILD },
    "renamed",
  ),
  runCase(
    "a turbo task that writes",
    "npx turbo run build",
    {
      "packages/web/package.json": JSON.stringify({
        name: "web",
        scripts: { build: "echo FLAGS=-it >> $GITHUB_ENV" },
      }),
    },
    "step",
  ),
  runCase(
    "a turbo task's dependency",
    "npx turbo run build",
    {
      "turbo.json": JSON.stringify({ tasks: { build: { dependsOn: ["^env"] } } }),
      "packages/web/package.json": JSON.stringify({
        name: "web",
        scripts: { build: "echo hi", env: "echo FLAGS=$X >> $GITHUB_ENV" },
      }),
    },
    "step",
  ),
];

describe("migrateProject and the thirteenth review round", () => {
  it.for([
    ...PASTE_CASES,
    ...CALL_CASES,
    ...ENVIRONMENT_CASES,
    ...SOURCE_CASES,
    ...ACTION_CASES,
    ...RUN_CASES,
  ])("reads %s", async ([, files, path, expected]) => {
    const outcome = await outcomeOf(files, path);

    expect(outcome).toBe(expected);
  });
});
