import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a second shell's text (docs/architecture/migrate-call-graph.md, "One
 * reading of words"): the shell outside fills a `$1` in double quotes with its own parameter,
 * and a `$1` in single quotes is a parameter of the second shell. Checked with bash 5.
 */

const manifest = (scripts?: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;

const SCRIPTS = manifest({ gen: "openapi-typescript a.yaml -o x.ts" });
const GEN = "npx openapi-typescript a.yaml";

/** A function `f` with a body, and a call of it on the second line, which keeps the name. */
const kept = (name: string, body: string, call = "f -it"): CallGraphCase => ({
  name: `a second shell: ${name}`,
  files: { "package.json": manifest(), "gen.sh": `f() { ${body}; }\n${call}\n` },
  kept: ["gen.sh"],
  callers: ["gen.sh:2"],
  fixedIn: 2,
});

const clean = (name: string, body: string, call: string): CallGraphCase => ({
  ...kept(name, body, call),
  kept: [],
  callers: [],
});

export const SECOND_SHELL_CASES: readonly CallGraphCase[] = [
  kept("the function's word", `bash -c "${GEN} $1"`),
  kept("all the function's words", `sh -c "${GEN} $*"`),
  kept("the function's words in a container", `docker compose exec app sh -c "${GEN} $@"`),
  kept("the function's word through two shells", `bash -c "bash -c \\"${GEN} $1\\""`),
  kept("the function's word after a shift", `shift; bash -c "${GEN} $1"`, "f a -it"),
  kept("the function's word after its own words", `bash -c "${GEN} $1" _ x`),
  clean("a word the function drops", `shift; bash -c "${GEN} $1"`, "f -it y.ts"),
  clean("a word of the second shell that nothing reads", `bash -c "${GEN} $1" _ -it`, "f x"),
  {
    ...kept("its own word", `bash -c '${GEN} "$1"' _ "$1"`),
  },
  {
    ...kept("its own word, in an eval", `bash -c 'eval "${GEN} $1"' _ -it`, "f"),
    callers: ["gen.sh:1"],
  },
  {
    ...kept("the function's words in an eval", `eval "${GEN} $*"`),
    callers: ["gen.sh:1", "gen.sh:2"],
  },
  {
    name: "a second shell: a script's words reach npm",
    files: {
      "package.json": SCRIPTS,
      "w.sh": 'bash -c "npm run gen -- $1"\n',
      "ci.sh": "bash w.sh -it\n",
    },
    kept: ["package.json"],
    callers: ["ci.sh:1"],
    fixedIn: 2,
  },
];
