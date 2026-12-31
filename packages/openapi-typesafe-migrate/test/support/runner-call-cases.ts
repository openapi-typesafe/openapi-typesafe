import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of the manifest and just front-ends (docs/architecture/
 * migrate-call-graph.md, stage 2), with a `shift` of more than one word. A package manager
 * appends the words of a call to the script's command, each by its own rule for `--`. npm drops
 * the first `--` (npm docs, `npm run-script`); pnpm passes it on from version 7 (pnpm changelog
 * 7.0.0); yarn 1 and bun 1.4 drop it and yarn 4 passes it on, so it may reach the script. A call in a shell
 * function forwards that function's words, which the graph follows to the function's callers,
 * by position.
 */

const manifest = (scripts: Readonly<Record<string, string>>): string =>
  `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;
const GEN = "openapi-typescript a.yaml -o x.ts";
const GEN_SCRIPT = manifest({ gen: GEN });
const SCRIPT_RUN = manifest({ gen: "bash gen.sh" });
/** A script whose generator reads the second word its runner passes. */
const SECOND = { "package.json": SCRIPT_RUN, "gen.sh": 'npx openapi-typescript a.yaml "$2"\n' };
const FORWARD = 'npx openapi-typescript a.yaml "$@"\n';
/** The line of the first script in `manifest` (above). */
const SCRIPT_LINE = "package.json:6";

const FORWARD_CASES: readonly CallGraphCase[] = [
  {
    name: "npm in a function passes the function's old flag to a script",
    files: { "package.json": GEN_SCRIPT, "ci.sh": 'f() { npm run gen -- "$1"; }\nf -it\n' },
    kept: ["package.json"],
    callers: ["ci.sh:2"],
  },
  {
    name: "npm in a function passes a word of the function that is no old flag",
    files: { "package.json": GEN_SCRIPT, "ci.sh": 'f() { npm run gen -- "$2"; }\nf -it y.ts\n' },
    kept: [],
    callers: [],
  },
  {
    name: "pnpm in a function passes the function's words to a script that forwards them",
    files: {
      "package.json": SCRIPT_RUN,
      "gen.sh": FORWARD,
      "ci.sh": 'f() { pnpm gen "$@"; }\nf -it\n',
    },
    kept: ["gen.sh"],
    callers: ["ci.sh:2"],
  },
];

const END_CASES: readonly CallGraphCase[] = [
  {
    name: "npm drops the first end of options, so the old flag is the script's first word",
    files: { ...SECOND, "ci.sh": "npm run gen -- -it\n" },
    kept: [],
    callers: [],
  },
  {
    name: "pnpm passes the end of options on, so the old flag is the script's second word",
    files: { ...SECOND, "ci.sh": "pnpm gen -- -it\n" },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
  },
  {
    name: "yarn may pass the end of options on, so the old flag may be the second word",
    files: { ...SECOND, "ci.sh": "yarn gen -- -it\n" },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
  },
  {
    name: "bun may pass the end of options on, so the old flag may be the second word",
    files: { ...SECOND, "ci.sh": "bun run gen -- -it\n" },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
  },
];

/**
 * A run by hand gives words the tool does not see: a step at the script, and the generator is
 * renamed, as for any body whose callers the project does not show.
 */
const ENTRY_CASES: readonly CallGraphCase[] = [
  {
    name: "a script that ends its options takes the words of a run by hand",
    files: { "package.json": manifest({ gen: `${GEN} --` }) },
    kept: [],
    callers: [SCRIPT_LINE],
  },
  {
    name: "a script that ends its options passes the words of a run by hand to a script",
    files: { "package.json": manifest({ gen: "bash gen.sh --" }), "gen.sh": FORWARD },
    kept: [],
    callers: [SCRIPT_LINE],
  },
];

const SHIFT_CASES: readonly CallGraphCase[] = [
  {
    name: "a shift of two drops both words of every call",
    files: { "gen.sh": 'f() { shift 2; npx openapi-typescript a.yaml "$@"; }\nf -it y.ts\n' },
    kept: [],
    callers: [],
  },
  {
    // bash leaves the words as they are when a shift asks for more than there are.
    name: "a shift of two with one word drops nothing",
    files: { "gen.sh": 'f() { shift 2; npx openapi-typescript a.yaml "$@"; }\nf -it\n' },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
  },
  {
    name: "a shift of two leaves the third word, renamed where it is written",
    files: { "gen.sh": 'f() { shift 2; npx openapi-typescript a.yaml "$@"; }\nf a b -it\n' },
    kept: [],
    callers: [],
    unchanged: { "gen.sh": "f a b --immutable" },
  },
  {
    name: "a shift of one after a shift of two",
    files: { "gen.sh": 'f() { shift 2; shift; npx openapi-typescript a.yaml "$@"; }\nf a -it b\n' },
    kept: [],
    callers: [],
  },
  {
    // `shift 2` fails on the one word that the first shift leaves, so `-it` stays.
    name: "a shift of two after a shift of one with too few words",
    files: { "gen.sh": 'f() { shift; shift 2; npx openapi-typescript a.yaml "$@"; }\nf a -it\n' },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
  },
  {
    name: "a shift of two of the words another function forwards",
    files: {
      "gen.sh":
        'f() { shift 2; npx openapi-typescript a.yaml "$@"; }\ng() { f "$@"; }\ng -it y.ts\n',
    },
    kept: [],
    callers: [],
  },
  {
    name: "a shift of two of words the call does not count",
    files: {
      "gen.sh": 'f() { shift 2; npx openapi-typescript a.yaml "$@"; }\nf $EXTRA a b -it\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
  },
  {
    name: "a copy of a parameter after a shift of two",
    files: {
      "gen.sh":
        'f() { shift 2; s="$1"; npx openapi-typescript a.yaml "$s"; }\nf -it b y.ts\nf -it\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:3"],
  },
];

const MANIFEST = manifest({});

/**
 * just gives a recipe's parameters by position (`gen a *rest`: `a` the first word, `rest` the
 * others) and pastes `{{x}}` into the line, which the shell then splits.
 */
const JUST_CASES: readonly CallGraphCase[] = [
  {
    name: "a just recipe's first parameter takes the old flag, the rest pass on",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      justfile: "gen a *rest:\n    bash gen.sh {{rest}}\n",
      "ci.sh": "just gen -it y.ts\n",
    },
    kept: [],
    callers: [],
  },
  {
    name: "a just recipe passes its rest parameter with an old flag on",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      justfile: "gen a *rest:\n    bash gen.sh {{rest}}\n",
      "ci.sh": "just gen y.ts -it\n",
    },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
  },
  {
    name: "a just variable set on the command line reaches a script",
    files: {
      "package.json": MANIFEST,
      "gen.sh": FORWARD,
      justfile: 'flags := ""\ngen:\n    bash gen.sh {{flags}}\n',
      "ci.sh": "just --set flags -it gen\n",
    },
    kept: ["gen.sh"],
    callers: ["ci.sh:1"],
  },
];

export const RUNNER_CALL_CASES: readonly CallGraphCase[] = [
  ...FORWARD_CASES,
  ...JUST_CASES,
  ...END_CASES,
  ...ENTRY_CASES,
  ...SHIFT_CASES,
];
