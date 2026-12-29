import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of the forms a wrapper may write its words in (docs/architecture/
 * migrate-call-graph.md, "Positions"), and of runners named by a variable or by their own words.
 * bash 5 and the real runners give the generator what each case says.
 */

const manifest = (scripts?: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;

const SCRIPTS = manifest({ gen: "openapi-typescript a.yaml -o x.ts" });
const CLEAN = { kept: [], callers: [], fixedIn: 2 } as const;
const KEPT = { kept: ["package.json"], callers: ["ci.sh:1"], fixedIn: 2 } as const;

/** A function `g` with a body and calls of it, none of which gives the generator an old flag. */
const clean = (name: string, body: string, calls: string): CallGraphCase => ({
  name,
  files: { "package.json": manifest(), "gen.sh": `g() { ${body}; }\n${calls}\n` },
  ...CLEAN,
});

const GEN = "npx openapi-typescript a.yaml";

export const WORD_FORM_CASES: readonly CallGraphCase[] = [
  {
    name: "a separator that only read uses beside a split parameter",
    files: {
      "package.json": manifest(),
      "gen.sh": `f() { ${GEN} $1; }\nwhile IFS= read -r l; do :; done <x\nf -it\n`,
    },
    ...CLEAN,
  },
  {
    name: "a split parameter of a command beside a generator with no parameters",
    files: {
      "package.json": manifest(),
      "gen.sh": `IFS=,\nr() { "$c" $1; }\n${GEN}\nr "$z"\n`,
    },
    ...CLEAN,
  },
  {
    name: "a call after a regex test in the file of the function",
    files: {
      "package.json": manifest(),
      "gen.sh": `f() { ${GEN} "$1"; }\nf x.ts\n[[ "$v" =~ ^v([0-9]+)$ ]] && m=1\nf -it "$m"\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 2,
  },
  clean(
    "a quoted word of two flags after a shift that may not run",
    `[ -n "$X" ] && shift; ${GEN} "$1"`,
    "g '-it --enum'",
  ),
  clean("the last word of a call with no old flag", `${GEN} "\${@: -1}"`, "g x y z"),
  clean("the last word after a shift", `shift 2; ${GEN} "\${@: -1}"`, "g x y z"),
  clean("all the words where there is one", `shift; ${GEN} \${1+"$@"}`, "g -it x"),
  clean("all the words in quotes where there is one", `shift; ${GEN} "\${1+"$@"}"`, "g -it x"),
  clean("one word where it is set", `${GEN} \${2+"$2"}`, "g -it x"),
  clean("one word where it is not empty", `${GEN} \${2:+"$2"}`, "g -it x"),
  clean(
    "a shift of the words of a caller that writes one more",
    `shift 2; ${GEN} "$@"`,
    'f() { g "$@" --enum; }\nf -it x\nf x -it',
  ),
  {
    name: "a word that stands only where it is set is an old flag",
    files: {
      "package.json": manifest(),
      "gen.sh": `g() { ${GEN} \${1+"$@"}; }\ng x -it\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 2,
    unchanged: { "gen.sh": "g x --immutable" },
  },
  {
    name: "the last word is an old flag",
    files: { "package.json": manifest(), "gen.sh": `g() { ${GEN} "\${@: -1}"; }\ng x -it\n` },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
    fixedIn: 2,
  },
  {
    name: "a second shell gets words its text does not read",
    files: { "package.json": SCRIPTS, "ci.sh": 'bash -c "npm run gen -- $1" _ -it\n' },
    kept: [],
    callers: ["ci.sh:1"],
    fixedIn: 2,
  },
  {
    name: "node runs a script with an old flag",
    files: { "package.json": SCRIPTS, "ci.sh": "node --run gen -- -it\n" },
    ...KEPT,
  },
  {
    name: "node passes the words of a script on after `--`",
    files: {
      "package.json": manifest({
        gen: "openapi-typescript a.yaml -o x.ts",
        a: "node --run gen -- --enum",
      }),
      "ci.sh": "pnpm a -it\n",
    },
    ...KEPT,
  },
  {
    name: "node reads a file with a word `--run` of its own",
    files: { "package.json": SCRIPTS, "ci.sh": "node build.js --run gen -- -it\n" },
    ...CLEAN,
  },
  {
    name: "a function gives npm the command, the script and an old flag",
    files: { "package.json": SCRIPTS, "ci.sh": 'n() { npm "$@"; }; n run gen -- -it\n' },
    ...KEPT,
  },
  {
    name: "a function gives npm the script and an old flag",
    files: { "package.json": SCRIPTS, "ci.sh": 'n() { npm run "$@"; }; n gen -- -it\n' },
    ...KEPT,
  },
  {
    name: "a function gives npm commands with no old flag",
    files: { "package.json": SCRIPTS, "ci.sh": 'n() { npm "$@"; }; n ci; n run gen\n' },
    ...CLEAN,
  },
  {
    name: "a variable names the package manager",
    files: { "package.json": SCRIPTS, "ci.sh": "PM=pnpm; $PM gen -it\n" },
    ...KEPT,
  },
  {
    name: "a variable names just",
    files: {
      "package.json": manifest(),
      justfile: `gen *a:\n    ${GEN} {{a}}\n`,
      "ci.sh": 'J=just; "$J" gen -it\n',
    },
    kept: ["justfile"],
    callers: ["ci.sh:1"],
    fixedIn: 2,
  },
];
