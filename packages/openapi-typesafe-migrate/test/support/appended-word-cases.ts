import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of words that pass through two runners (docs/architecture/
 * migrate-call-graph.md, "Manifest front-end"): the inner one reads the words that the outer
 * one appends by its own rule for `--` (runner-rules.ts), checked with the real npm, pnpm,
 * yarn 1 and 4 and bun.
 */

const manifest = (scripts: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;

const GEN = "openapi-typescript a.yaml -o x.ts";
const KEPT = { kept: ["package.json"], callers: ["ci.sh:1"], fixedIn: 2 } as const;
const RENAMED = { kept: [], callers: [], fixedIn: 2 } as const;

/** A project whose `ci.sh` runs `line`, and whose script `a` runs the generator's script. */
const through = (inner: string, line: string, gen = GEN): CallGraphCase["files"] => ({
  "package.json": manifest({ gen, a: inner }),
  "ci.sh": `${line}\n`,
});

export const APPENDED_WORD_CASES: readonly CallGraphCase[] = [
  {
    name: "pnpm passes `--` on to an npm that then passes the old flag",
    files: through("npm run gen", "pnpm a -- -it"),
    ...KEPT,
  },
  {
    name: "npm passes the second `--` on to an npm that then passes the old flag",
    files: through("npm run gen", "npm run a -- -- -it"),
    ...KEPT,
  },
  {
    name: "npm reads an old flag that pnpm appends without `--` as its own option",
    files: through("npm run gen", "pnpm a -it"),
    ...RENAMED,
  },
  {
    name: "a function gives an npm without `--` an old flag, which npm reads as its own",
    files: { ...through("echo", 'r() { npm run gen "$@"; }\nr -it') },
    ...RENAMED,
  },
  {
    name: "a function gives an npm the `--` and an old flag",
    files: through("echo", 'r() { npm run gen "$@"; }; r -- -it'),
    ...KEPT,
  },
  {
    name: "bun may pass `--` on to an npm that then passes the old flag",
    files: through("npm run gen", "bun run a -- -it"),
    ...KEPT,
  },
  {
    name: "yarn may drop the `--` that pnpm appends, so the old flag may be the first word",
    files: {
      ...through("yarn gen", "pnpm a -- -it", "bash gen.sh"),
      "gen.sh": 'npx openapi-typescript a.yaml "$1"\n',
    },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
    fixedIn: 2,
  },
  {
    name: "a task runner fills a placeholder with an old flag after `--`",
    files: through('run-s "gen -- {@}"', "pnpm a -- -it"),
    ...KEPT,
  },
];
