import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a wrapper whose own `shift` or `set` may not run, or drops a count the
 * run gives (docs/architecture/migrate-call-graph.md, "Positions"): no positional word after it
 * has a known place, so each may hold any word of the wrapper's callers. bash 5 gives the
 * generator the old flag in every case that keeps its name.
 */

const manifest = (scripts?: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;

const GEN_SCRIPT = manifest({ gen: "openapi-typescript a.yaml -o x.ts" });
const GEN_FILE = 'npx openapi-typescript a.yaml "$1"\n';
const CI = ["ci.sh:1"];

/** Each way to shift that leaves the words unknown, with a call that gives `-it` as `$1`. */
const UNSURE_SHIFTS = [
  ["in an if", 'if [ "$1" = --ci ]; then shift; fi', "--ci -it"],
  ["after a test", '[ "$1" = --ci ] && shift', "--ci -it"],
  ["in a loop", 'while [ "$1" = -v ]; do shift; done', "-v -v -it"],
  ["in a case", 'case "$1" in --ci) shift ;; esac', "--ci -it"],
  ["of a variable count", "n=1; shift $n", "y -it"],
  ["of a computed count", "while getopts v o; do :; done; shift $((OPTIND-1))", "-v -it"],
] as const;

/** Each runner of the generator that gets the wrapper's `$1`, and the file that keeps its name. */
const RUNNERS = [
  ["a script", 'bash gen.sh "$1"', { "gen.sh": GEN_FILE }, "gen.sh"],
  ["npm", 'npm run gen -- "$1"', {}, "package.json"],
  ["pnpm", 'pnpm gen "$1"', {}, "package.json"],
  [
    "just",
    'just gen "$1"',
    { justfile: "gen a:\n    npx openapi-typescript a.yaml {{a}}\n" },
    "justfile",
  ],
] as const;

const WRAPPER_CASES: readonly CallGraphCase[] = UNSURE_SHIFTS.flatMap(([shift, text, words]) =>
  RUNNERS.map(
    ([runner, call, files, kept]): CallGraphCase => ({
      name: `a wrapper with a shift ${shift} passes an old flag to ${runner}`,
      files: {
        "package.json": kept === "package.json" ? GEN_SCRIPT : manifest(),
        ...files,
        "w.sh": `${text}\n${call}\n`,
        "ci.sh": `bash w.sh ${words}\n`,
      },
      kept: [kept],
      callers: CI,
      fixedIn: 2,
    }),
  ),
);

const TEXT_CASES: readonly CallGraphCase[] = [
  {
    name: "a function with a shift that may not run passes an old flag to a function",
    files: {
      "package.json": manifest(),
      "ci.sh": [
        'g() { npx openapi-typescript a.yaml "$1"; }',
        'r() { [ "$1" = -q ] && shift; g "$1"; }',
        "r -q -it",
        "",
      ].join("\n"),
    },
    kept: ["ci.sh"],
    callers: ["ci.sh:3"],
    fixedIn: 2,
  },
  {
    name: "a shift that may not run before words with no old flag",
    files: {
      "package.json": GEN_SCRIPT,
      "w.sh": 'if [ "$1" = --ci ]; then shift; fi\nnpm run gen -- "$1"\n',
      "ci.sh": "bash w.sh --ci --enum\n",
    },
    kept: [],
    callers: [],
    fixedIn: 2,
  },
  {
    name: "a set that replaces the caller's words before a forward",
    files: {
      "package.json": GEN_SCRIPT,
      "w.sh": 'set -- --enum x\nnpm run gen -- "$1"\n',
      "ci.sh": "bash w.sh -it\n",
    },
    kept: [],
    callers: [],
    fixedIn: 2,
  },
  {
    name: "a copy of a parameter made before a set that replaces the caller's words",
    files: {
      "package.json": GEN_SCRIPT,
      "w.sh": 's="$1"\nset -- --enum\nnpm run gen -- "$s"\n',
      "ci.sh": "bash w.sh -it\n",
    },
    kept: ["package.json"],
    callers: CI,
    fixedIn: 2,
  },
  {
    name: "a word after one that a set replaced keeps its place",
    files: {
      "package.json": manifest(),
      "gen.sh": 'npx openapi-typescript a.yaml "$2"\n',
      "w.sh": 'set -- --enum\nbash gen.sh "$1" -it\n',
      "ci.sh": "bash w.sh\n",
    },
    kept: ["gen.sh"],
    callers: ["w.sh:2"],
    fixedIn: 2,
  },
];

export const UNSURE_SHIFT_CASES: readonly CallGraphCase[] = [...WRAPPER_CASES, ...TEXT_CASES];
