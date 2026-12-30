/**
 * The acceptance cases of the call graph (docs/architecture/migrate-call-graph.md): small
 * projects whose callers pass words to the generator through another body, with the result the
 * design expects. `fixedIn` is the stage that makes the case pass; 0 is a control that passes on
 * main already.
 */

import { APPENDED_WORD_CASES } from "./appended-word-cases.js";
import { BUILTIN_WRITE_CASES } from "./builtin-write-cases.js";
import { BUN_SCRIPT_CASES } from "./bun-script-cases.js";
import { COMMAND_WRITE_CASES } from "./command-write-cases.js";
import { FLAG_PLACE_CASES } from "./flag-place-cases.js";
import { HELD_WORD_CASES } from "./held-word-cases.js";
import { HOST_TEXT_CASES } from "./host-text-cases.js";
import { JUST_GENERATOR_CASES } from "./just-generator-cases.js";
import { JUST_MODULE_CASES } from "./just-module-cases.js";
import { MANIFEST_GENERATOR_CASES } from "./manifest-generator-cases.js";
import { OWN_RUN_CASES } from "./own-run-cases.js";
import { PARTIAL_CALLER_CASES } from "./partial-caller-cases.js";
import { RUNNER_CALL_CASES } from "./runner-call-cases.js";
import { SECOND_SHELL_CASES } from "./second-shell-cases.js";
import { UNKNOWN_PROGRAM_CASES } from "./unknown-program-cases.js";
import { UNSURE_SHIFT_CASES } from "./unsure-shift-cases.js";
import { WORD_FORM_CASES } from "./word-form-cases.js";
import { WORD_RUNNER_CASES } from "./word-runner-cases.js";
import { WORKSPACE_CALL_CASES } from "./workspace-call-cases.js";

export interface CallGraphCase {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  /** The files that keep the old generator's name. */
  readonly kept: readonly string[];
  /** The places of the `caller-arguments` steps, sorted. */
  readonly callers: readonly string[];
  /** Texts that must still be in a file after the migration. */
  readonly unchanged?: Readonly<Record<string, string>>;
  readonly fixedIn: 0 | 1 | 2 | 3 | 4;
}

const manifest = (scripts?: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;
const MANIFEST = manifest();
const GEN_SCRIPT = manifest({ gen: "openapi-typescript a.yaml -o x.ts" });
const FORWARD = 'npx openapi-typescript a.yaml "$@"\n';
/** Sixteen words, the positions below the cap of the call graph (caller-pass.ts). */
const PAST_CAP = "a b c d e f g h i j k l m n o p";
const LIB_F = 'f() { npx openapi-typescript a.yaml "$@"; }\n';
const composite = (run: string): string =>
  `runs:\n  using: composite\n  steps:\n    - run: ${run}\n      shell: bash\n`;
const workflow = (step: string): string =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - ${step}\n`;
const ACTION_USE = { ".github/workflows/a.yml": workflow("uses: ./gen") };
/** A workflow expression of the caller's input, written so that no template reads it. */
const INPUT_FLAGS = ["$", "{{ inputs.flags }}"].join("");
/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");

const COMPOSITE_CASES: readonly CallGraphCase[] = [
  {
    name: "a composite action runs npm with an old flag",
    files: {
      "package.json": GEN_SCRIPT,
      "gen/action.yml": composite("npm run gen -- -it"),
      ...ACTION_USE,
    },
    kept: ["package.json"],
    callers: ["gen/action.yml:4"],
    fixedIn: 3,
  },
  {
    name: "a composite action runs pnpm with an old flag",
    files: {
      "package.json": GEN_SCRIPT,
      "gen/action.yml": composite("pnpm gen -it"),
      ...ACTION_USE,
    },
    kept: ["package.json"],
    callers: ["gen/action.yml:4"],
    fixedIn: 3,
  },
  {
    name: "a composite action sets a make name to an old flag",
    files: {
      "package.json": MANIFEST,
      Makefile: "F = --enum\ngen:\n\tnpx openapi-typescript a.yaml $(F)\n",
      "gen/action.yml": composite("make gen F=-it"),
      ...ACTION_USE,
    },
    kept: ["Makefile"],
    callers: ["gen/action.yml:4"],
    fixedIn: 4,
  },
  {
    name: "a workflow step runs npm with an old flag (control)",
    files: {
      "package.json": GEN_SCRIPT,
      ".github/workflows/a.yml": workflow("run: npm run gen -- -it"),
    },
    kept: ["package.json"],
    callers: [".github/workflows/a.yml:6"],
    fixedIn: 0,
  },
  {
    name: "a composite action runs the generator itself (control)",
    files: {
      "package.json": MANIFEST,
      "gen/action.yml": composite("npx openapi-typescript a.yaml -it"),
      ...ACTION_USE,
    },
    kept: [],
    callers: [],
    fixedIn: 0,
  },
];

const SHELL_CASES: readonly CallGraphCase[] = [
  {
    name: "a forward in the generator's own file",
    files: {
      "package.json": MANIFEST,
      "lib.sh": `${LIB_F}g() { f "$@"; }\n`,
      "main.sh": ". ./lib.sh\ng -it\n",
    },
    kept: ["lib.sh"],
    callers: ["main.sh:2"],
    fixedIn: 1,
  },
  {
    name: "a forward in another sourced file (control)",
    files: {
      "package.json": MANIFEST,
      "s1.sh": LIB_F,
      "s0.sh": '. ./s1.sh\ng() { f "$@"; }\n',
      "main.sh": ". ./s0.sh\ng -it\n",
    },
    kept: ["s1.sh"],
    callers: ["main.sh:2"],
    fixedIn: 0,
  },
  {
    name: "a cycle of forwarding functions in one file",
    files: {
      "package.json": MANIFEST,
      "lib.sh": `${LIB_F}g() { f "$@"; h "$@"; }\nh() { g "$@"; }\n`,
      "main.sh": ". ./lib.sh\nh -it\n",
    },
    kept: ["lib.sh"],
    callers: ["main.sh:2"],
    fixedIn: 1,
  },
  {
    name: "a cycle of forwarding scripts",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      "a.sh": 'bash gen.sh "$@"\nbash b.sh "$@"\n',
      "b.sh": 'bash a.sh "$@"\n',
      "ci.sh": "bash b.sh -it\n",
    },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
    fixedIn: 1,
  },
  {
    name: "a chain of forwarding scripts",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      "a.sh": 'bash gen.sh "$@"\n',
      "ci.sh": "bash a.sh -it\n",
    },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
    fixedIn: 1,
  },
];

const POSITION_CASES: readonly CallGraphCase[] = [
  {
    name: "a caller's old flag is a word the generator does not read",
    files: {
      "package.json": MANIFEST,
      "lib.sh": 'f() { npx openapi-typescript a.yaml "$2"; }\n',
      "main.sh": ". ./lib.sh\nf -it x.ts\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a caller's old flag that the generator does not read, in one file",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'f() { npx openapi-typescript a.yaml "$2"; }\nf -it x.ts\n',
    },
    kept: [],
    callers: [],
    unchanged: { "gen.sh": "f -it x.ts" },
    fixedIn: 1,
  },
  {
    name: "a shift drops the caller's old flag",
    files: {
      "package.json": MANIFEST,
      "lib.sh": 'f() { shift; npx openapi-typescript a.yaml "$@"; }\n',
      "main.sh": ". ./lib.sh\nf -it --enum\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "an offset forward drops the caller's old flag",
    files: {
      "package.json": MANIFEST,
      "lib.sh": `${LIB_F}g() { f "\${@:2}"; }\n`,
      "main.sh": ". ./lib.sh\ng -it --enum\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // Bash 5: `other` gets -it; the generator gets a.yaml and q. Past the cap of 16 the slot is
    // widened, so the old flag is not proven elsewhere: the name stays and -it is never edited.
    name: "a body past the position cap gives an old flag to another command",
    files: {
      "package.json": MANIFEST,
      "gen.sh": `f() { other "\${18}"; npx openapi-typescript a.yaml "\${17}"; }\nf ${PAST_CAP} q -it\n`,
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
    unchanged: { "gen.sh": "q -it" },
    fixedIn: 0,
  },
  {
    // Bash 5: the generator gets a.yaml -o b.ts --enum -it. Five positions are below the cap.
    name: "a body that reads five positions renames the flag its caller passes",
    files: {
      "package.json": MANIFEST,
      "gen.sh":
        'f() { npx openapi-typescript "$1" "$2" "$3" "$4" "$5"; }\nf a.yaml -o b.ts --enum -it\n',
    },
    kept: [],
    callers: [],
    unchanged: { "gen.sh": "f a.yaml -o b.ts --enum --immutable" },
    fixedIn: 1,
  },
  {
    // Bash 5: the generator gets a.yaml -it from the tenth word.
    name: "a body that reads its tenth word renames the flag its caller passes",
    files: {
      "package.json": MANIFEST,
      "gen.sh": `f() { npx openapi-typescript a.yaml "${braced("10")}"; }\nf 1 2 3 4 5 6 7 8 9 -it\n`,
    },
    kept: [],
    callers: [],
    unchanged: { "gen.sh": "f 1 2 3 4 5 6 7 8 9 --immutable" },
    fixedIn: 1,
  },
  {
    // Bash 5: with X=a the generator's $2 is -it; with X unset it is empty.
    name: "an unquoted expansion before the old flag, read as $2",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'f() { npx openapi-typescript a.yaml "$2"; }\nf $X -it\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
    unchanged: { "gen.sh": "f $X -it" },
    fixedIn: 0,
  },
  {
    // Bash 5: with X unset the generator's $1 is -it; with X=a it is a.
    name: "an unquoted expansion before the old flag, read as $1",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'f() { npx openapi-typescript a.yaml "$1"; }\nf $X -it\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
    unchanged: { "gen.sh": "f $X -it" },
    fixedIn: 0,
  },
  {
    // Bash 5: a brace word gives two fields, so -it is the generator's $3, not $2.
    name: "a brace word before the old flag, read as $2",
    files: {
      "package.json": MANIFEST,
      "lib.sh": 'f() { npx openapi-typescript a.yaml "$2"; }\n',
      "main.sh": ". ./lib.sh\nf {a,b} -it\n",
    },
    kept: ["lib.sh"],
    callers: ["main.sh:2"],
    fixedIn: 0,
  },
  {
    name: "an offset forward passes the caller's old flag",
    files: {
      "package.json": MANIFEST,
      "lib.sh": `${LIB_F}g() { f "\${@:2}"; }\n`,
      "main.sh": ". ./lib.sh\ng x -it\n",
    },
    kept: ["lib.sh"],
    callers: ["main.sh:2"],
    fixedIn: 1,
  },
  {
    // The `"$@"` of an `sh -c` script reads the words of the `sh -c`, which xargs appends to,
    // not the parameters of the file (mix check fd-xargs-call).
    name: "a forward in an sh -c script that xargs runs (control)",
    files: {
      "package.json": MANIFEST,
      "ci/run.sh":
        'gen() { npx openapi-typescript a.yaml "$@"; }\nexport -f gen\necho -it | xargs bash -c \'gen "$@"\' _\n',
    },
    kept: [],
    callers: ["ci/run.sh:3"],
    fixedIn: 0,
  },
];

const JUST_CASES: readonly CallGraphCase[] = [
  {
    name: "a just recipe passes its arguments to a forwarding script",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      justfile: "gen *args:\n    bash gen.sh {{args}}\n",
      "ci.sh": "just gen -it\n",
    },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
    fixedIn: 2,
  },
  {
    name: "a just recipe calls a recipe that passes its arguments to a script",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      justfile: "gen *args:\n    bash gen.sh {{args}}\nci:\n    just gen -it\n",
    },
    kept: ["gen.sh"],
    callers: ["justfile:4"],
    fixedIn: 2,
  },
  {
    name: "a just recipe passes its arguments to an npm script",
    files: {
      "package.json": manifest({ gen: "openapi-typescript a.yaml" }),
      "ci.sh": "just types -it\n",
      justfile: "types *flags:\n    npm run gen -- {{flags}}\n",
    },
    kept: ["package.json"],
    callers: ["ci.sh:1"],
    fixedIn: 2,
  },
  {
    name: "a just command line sets an exported variable the recipe reads",
    files: {
      "package.json": manifest({ gen: "just f=-it gen" }),
      justfile: 'export f := "--immutable"\ngen:\n    npx openapi-typescript a.yaml $f\n',
    },
    kept: ["justfile"],
    callers: ["package.json:6"],
    fixedIn: 2,
  },
  {
    name: "an exported just variable read by a grandchild script (value owner)",
    files: {
      "package.json": manifest({ gen: "just f=-it gen" }),
      justfile: 'export f := "--enum"\ngen:\n    bash gen.sh\n',
      "gen.sh": "npx openapi-typescript a.yaml $f\n",
    },
    kept: ["gen.sh"],
    callers: [],
    fixedIn: 0,
  },
];

const OTHER_CASES: readonly CallGraphCase[] = [
  {
    name: "two callers of one npm script, one of them in a Jenkinsfile",
    files: {
      "package.json": manifest({
        gen: "openapi-typescript a.yaml",
        ci: "npm run gen -- --immutable-types",
      }),
      Jenkinsfile: "sh 'npm run gen -- -it'\n",
    },
    kept: ["package.json"],
    callers: ["Jenkinsfile:1", "package.json:7"],
    fixedIn: 3,
  },
  {
    name: "a CI env value read by a grandchild script (value owner)",
    files: {
      "package.json": MANIFEST,
      "gen.sh": "npx openapi-typescript a.yaml $FLAGS\n",
      ".github/workflows/a.yml": workflow("run: bash gen.sh\n        env:\n          FLAGS: -it"),
    },
    kept: ["gen.sh"],
    callers: [],
    fixedIn: 0,
  },
  {
    name: "a make command-line name reaches a sub-make",
    files: {
      "package.json": MANIFEST,
      Makefile: "gen:\n\t$(MAKE) -C sub gen\n",
      "sub/Makefile": "F = --enum\ngen:\n\tnpx openapi-typescript a.yaml $(F)\n",
      "ci.sh": "make gen F=-it\n",
    },
    kept: ["sub/Makefile"],
    callers: ["ci.sh:1"],
    fixedIn: 4,
  },
  {
    name: "a Taskfile task gets its command-line words",
    files: {
      "package.json": MANIFEST,
      "Taskfile.yml":
        "version: '3'\ntasks:\n  gen:\n    cmds:\n      - npx openapi-typescript a.yaml {{.CLI_ARGS}}\n",
      "ci.sh": "task gen -- -it\n",
    },
    kept: ["Taskfile.yml"],
    // No slots for a task's or a workflow's inputs (migrate-call-graph.md): the name is kept
    // with a step at the hole, not at the caller.
    callers: [],
    fixedIn: 3,
  },
  {
    name: "a reusable workflow gets an input from its caller",
    files: {
      "package.json": MANIFEST,
      ".github/workflows/gen.yml": `on:\n  workflow_call:\n    inputs:\n      flags:\n        type: string\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx openapi-typescript a.yaml ${INPUT_FLAGS}\n`,
      ".github/workflows/ci.yml":
        "on: push\njobs:\n  b:\n    uses: ./.github/workflows/gen.yml\n    with:\n      flags: -it\n",
    },
    kept: [".github/workflows/gen.yml"],
    callers: [],
    fixedIn: 3,
  },
];

/**
 * Runs whose words a later line of the same text gives (the independent review of stage 1): a
 * `\` continuation, a block, a manager's `--`, a list of arguments. Each stage that reads its
 * format joins the lines, as "A line is read whole" says.
 */
const CONTINUED_CASES: readonly CallGraphCase[] = [
  {
    name: "a Dockerfile RUN continues the run on the next line",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      Dockerfile: "FROM node\nRUN bash gen.sh \\\n  -it\n",
    },
    kept: ["gen.sh"],
    callers: ["Dockerfile:2"],
    fixedIn: 4,
  },
  {
    name: "a workflow block continues the run on the next line",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      ".github/workflows/a.yml": workflow("run: |\n          bash gen.sh \\\n            -it"),
    },
    kept: ["gen.sh"],
    callers: [".github/workflows/a.yml:7"],
    fixedIn: 3,
  },
  {
    name: "a Jenkinsfile block continues the run on the next line",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      Jenkinsfile: "node {\n  sh '''\n    bash gen.sh \\\n      -it\n  '''\n}\n",
    },
    kept: ["gen.sh"],
    callers: ["Jenkinsfile:3"],
    fixedIn: 3,
  },
  {
    name: "a workflow passes an old flag after npm's -- to a forwarding script",
    files: {
      "package.json": manifest({ gen: "bash gen.sh" }),
      "gen.sh": FORWARD,
      ".github/workflows/a.yml": workflow("run: npm run gen -- -it"),
    },
    kept: ["gen.sh"],
    callers: [".github/workflows/a.yml:6"],
    fixedIn: 1,
  },
  {
    name: "a tasks.json gives the run its words on another line",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      ".vscode/tasks.json":
        '{\n  "tasks": [\n    {\n      "command": "bash gen.sh",\n      "args": ["-it"]\n    }\n  ]\n}\n',
    },
    kept: ["gen.sh"],
    callers: [".vscode/tasks.json:4"],
    fixedIn: 3,
  },
];

export const CALL_GRAPH_CASES: readonly CallGraphCase[] = [
  ...COMPOSITE_CASES,
  ...SHELL_CASES,
  ...POSITION_CASES,
  ...JUST_CASES,
  ...JUST_GENERATOR_CASES,
  ...OTHER_CASES,
  ...CONTINUED_CASES,
  ...FLAG_PLACE_CASES,
  ...HELD_WORD_CASES,
  ...HOST_TEXT_CASES,
  ...COMMAND_WRITE_CASES,
  ...BUILTIN_WRITE_CASES,
  ...RUNNER_CALL_CASES,
  ...UNKNOWN_PROGRAM_CASES,
  ...UNSURE_SHIFT_CASES,
  ...APPENDED_WORD_CASES,
  ...PARTIAL_CALLER_CASES,
  ...JUST_MODULE_CASES,
  ...WORD_FORM_CASES,
  ...WORD_RUNNER_CASES,
  ...WORKSPACE_CALL_CASES,
  ...BUN_SCRIPT_CASES,
  ...OWN_RUN_CASES,
  ...SECOND_SHELL_CASES,
  ...MANIFEST_GENERATOR_CASES,
];
