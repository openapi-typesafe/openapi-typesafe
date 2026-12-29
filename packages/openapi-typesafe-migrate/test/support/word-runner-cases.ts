import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a body or a program that runs its own words as a command (docs/
 * architecture/migrate-call-graph.md, "Commands among the words"): `run() { "$@"; }`, then
 * `run npm run gen -- -it` runs npm, as the caller wrote it.
 */

const manifest = (scripts?: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;
const SCRIPTS = manifest({ gen: "openapi-typescript a.yaml -o x.ts" });
const GEN = "npx openapi-typescript a.yaml";
const CALL = "npm run gen -- -it";

/** A shell file beside a script `gen` that keeps its name, for the call at line 2 of the file. */
const kept = (name: string, body: string, call: string): CallGraphCase => ({
  name,
  files: { "package.json": SCRIPTS, "ci.sh": `${body}\n${call}\n` },
  kept: ["package.json"],
  callers: ["ci.sh:2"],
  fixedIn: 2,
});

/** The same where nothing runs the words. */
const clean = (name: string, body: string, call: string): CallGraphCase => ({
  ...kept(name, body, call),
  kept: [],
  callers: [],
});

const KEPT_CASES: readonly CallGraphCase[] = [
  kept("a function that runs its words", 'run() { "$@"; }', `run ${CALL}`),
  kept("a function that prints and runs its words", 'run() { echo "+ $*"; "$@"; }', `run ${CALL}`),
  kept("a function that times its words", 'run() { time "$@" || exit 1; }', "run pnpm gen -it"),
  kept(
    "a function that repeats its words",
    'retry() { for i in 1 2; do "$@" && return; done; }',
    `retry ${CALL}`,
  ),
  kept(
    "a function that takes a count before its words",
    'retry() { n=$1; shift; until "$@"; do n=$((n-1)); done; }',
    `retry 3 ${CALL}`,
  ),
  kept("a function that evaluates its words", 'run() { eval "$@"; }', `run ${CALL}`),
  kept(
    "a function that runs a copy of its words",
    `run() { local cmd=("$@"); "\${cmd[@]}"; }`,
    `run ${CALL}`,
  ),
  kept(
    "a function that gives its words to one that runs them",
    'try() { "$@"; }; run() { echo "$1"; try "$@"; }',
    `run ${CALL}`,
  ),
  kept("a program the tool does not know", ":", `retry-cli --times 3 ${CALL}`),
  {
    name: "a file that runs its words",
    files: {
      "package.json": SCRIPTS,
      "r.sh": 'set -x\nexec "$@"\n',
      "ci.sh": `bash r.sh ${CALL}\n`,
    },
    kept: ["package.json"],
    callers: ["ci.sh:1"],
    fixedIn: 2,
  },
  {
    name: "a workflow step that runs a file with a command",
    files: {
      "package.json": SCRIPTS,
      ".github/workflows/a.yml": `on: push\njobs:\n  a:\n    steps:\n      - run: ./retry.sh ${CALL}\n`,
    },
    kept: ["package.json"],
    callers: [".github/workflows/a.yml:5"],
    fixedIn: 2,
  },
  {
    name: "a function that runs another function of its words",
    files: {
      "package.json": manifest(),
      "ci.sh": `run() { "$@"; }\ng() { ${GEN} "$@"; }\nrun g -it\ng --enum\n`,
    },
    kept: ["ci.sh"],
    callers: ["ci.sh:3"],
    fixedIn: 2,
  },
];

const SOURCED_CASES: readonly CallGraphCase[] = [
  {
    name: "a sourced function that runs another function of its words",
    files: {
      "package.json": manifest(),
      "lib.sh": 'run() { "$@"; }\n',
      "ci.sh": `. ./lib.sh\ng() { ${GEN} "$@"; }\nrun g -it\ng --enum\n`,
    },
    kept: ["ci.sh"],
    callers: ["ci.sh:3"],
    fixedIn: 2,
  },
];

const CLEAN_CASES: readonly CallGraphCase[] = [
  clean("a function that only prints its words", 'say() { echo "$@"; }', `say ${CALL}`),
  clean("a builtin that prints a command", ":", `echo ${CALL}`),
  clean("a function that runs its words with no old flag", 'run() { "$@"; }', "run npm run gen"),
  clean("a message that names a manager", ":", 'warn "manager pnpm $A differs from pnpm $B"'),
  {
    name: "a function that runs another function with no old flag",
    files: {
      "package.json": manifest(),
      "ci.sh": `run() { "$@"; }\ng() { ${GEN} "$@"; }\nrun g --enum\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 2,
  },
  {
    name: "a script named as a function of the file",
    files: {
      "package.json": manifest({ g: "tsc" }),
      "ci.sh": `run() { "$@"; }\ng() { ${GEN} "$@"; }\nrun npm run g -- -it\ng --enum\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 2,
  },
];

export const WORD_RUNNER_CASES: readonly CallGraphCase[] = [
  ...KEPT_CASES,
  ...SOURCED_CASES,
  ...CLEAN_CASES,
];
