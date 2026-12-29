import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a script with several callers (docs/architecture/migrate-call-graph.md,
 * "Decision"): only a caller that passes an old flag must be one the tool can rename. A caller
 * with other words never keeps the name, and one the tool cannot see past gets its step.
 */

const manifest = (scripts: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;

const GEN = "openapi-typescript a.yaml -o x.ts";
const SCRIPTS = manifest({ gen: GEN, "gen:it": "npm run gen -- -it" });
const RENAMED = { "package.json": "npm run gen -- --immutable" } as const;

/** Callers in other files that pass no old flag, by the file they are written in. */
const HARMLESS: readonly (readonly [path: string, text: string])[] = [
  ["ci.sh", "npm run gen -- --enum\n"],
  ["ci.sh", "npm run gen -- --immutable\n"],
  ["ci.sh", 'npm run gen -- -o "$OUT"\n'],
  ["ci.sh", "npm run gen -- '-it --enum'\n"],
  [
    ".github/workflows/ci.yml",
    "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run gen -- --enum\n",
  ],
  ["Dockerfile", "FROM node:22\nRUN npm run gen -- --enum\n"],
  ["Makefile", "gen:\n\tnpm run gen -- --enum\n"],
];

const HARMLESS_CASES = HARMLESS.map(
  ([path, text]): CallGraphCase => ({
    name: `a caller in ${path} with no old flag keeps no name: ${text.trim().split("\n").at(-1)}`,
    files: { "package.json": SCRIPTS, [path]: text },
    ...{ kept: [], callers: [], unchanged: RENAMED, fixedIn: 2 },
  }),
);

/** Callers the tool cannot see past: a step there, and the rename all the same. */
const OPEN_CASES = ['npm run gen -- "$@"\n', "npm run gen -- $EXTRA\n"].map(
  (text): CallGraphCase => ({
    name: `a caller with words the tool does not see gets a step alone: ${text.trim()}`,
    files: { "package.json": SCRIPTS, "ci.sh": text },
    ...{ kept: [], callers: ["ci.sh:1"], unchanged: RENAMED, fixedIn: 2 },
  }),
);

export const PARTIAL_CALLER_CASES: readonly CallGraphCase[] = [
  ...HARMLESS_CASES,
  ...OPEN_CASES,
  {
    name: "a caller in another file with an old flag keeps the name in both",
    files: { "package.json": SCRIPTS, "ci.sh": "npm run gen -- -it\n" },
    kept: ["package.json"],
    callers: ["ci.sh:1", "package.json:7"],
    fixedIn: 2,
  },
  {
    name: "a quoted word of two flags is no old flag, and keeps no name",
    files: { "package.json": manifest({ gen: GEN }), "ci.sh": "npm run gen -- '-it --enum'\n" },
    ...{ kept: [], callers: [], fixedIn: 2 },
  },
  {
    name: "a function passes the split fields of a quoted word, so its old flag keeps the name",
    files: {
      "package.json": manifest({}),
      "ci.sh": "f() { npx openapi-typescript a.yaml $1; }\nf '-it --enum'\n",
    },
    ...{ kept: ["ci.sh"], callers: ["ci.sh:2"], fixedIn: 2 },
  },
];
