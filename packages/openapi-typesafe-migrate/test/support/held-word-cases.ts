import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of a variable whose value holds several words (docs/architecture/
 * migrate-call-graph.md, "Flag places"): the shell splits it where it is not quoted, so an old
 * flag may stand anywhere in the value; in quotes it is one word.
 */

const manifest = (generator: string): string => {
  const scripts = { gen: generator };
  return `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts }, null, 2)}\n`;
};
const SCRIPTS = manifest("openapi-typescript a.yaml -o x.ts");
const NO_SPEC = manifest("openapi-typescript");
const NO_SCRIPTS = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;
const RUN = "npm run gen --";

/** A shell file beside a script `gen`, and the lines of it that get a step. */
const shell = (
  name: string,
  lines: readonly string[],
  callers: readonly string[],
  gen = SCRIPTS,
): CallGraphCase => ({
  name,
  files: { "package.json": gen, "ci.sh": `${lines.join("\n")}\n` },
  kept: [],
  callers,
  fixedIn: 2,
});

const STEP = ["ci.sh:2"];

const SPLIT_CASES: readonly CallGraphCase[] = [
  shell("a flag after a path", ['F="b.yaml -it"', `${RUN} $F`], STEP),
  shell("a flag after a blank", ['F=" -it"', `${RUN} \${F}`], STEP),
  shell("a flag on its own line of a value", ['F="\n  b.yaml\n  -it"', `${RUN} $F`], ["ci.sh:4"]),
  shell("a flag of an exported value", ['export F="b.yaml -it"', `pnpm gen $F`], STEP),
  shell("a flag of a readonly value", ['readonly F="b.yaml -it"', `${RUN} $F`], STEP),
  shell("a flag of a local value", ['m() { local F="b.yaml -it"; ', `${RUN} $F; }`, "m"], STEP),
  shell("a flag added to a value", ["F=b.yaml", 'F+=" -it"', `${RUN} $F`], ["ci.sh:3"]),
  shell("a flag after the value of an option", ['F="y.ts -it"', `${RUN} -o $F`], STEP),
  shell("a flag after an unknown word of a value", ['F="b.yaml $X"', `${RUN} $F`], STEP),
  shell("a flag that another separator splits off", ['F="b.yaml:-it"; IFS=:', `${RUN} $F`], STEP),
  shell(
    "a value the function of the call splits",
    ['F="b.yaml -it"', `g() { ${RUN} $1; }; g "$F"`],
    STEP,
  ),
  shell("a flag after the spec of a value", ['F="b.yaml -it"', `${RUN} $F`], STEP, NO_SPEC),
  shell("a flag in the place of the spec", ["F=-it", `${RUN} "$F"`], STEP, NO_SPEC),
  shell("a flag in the place of an output", ["F=-it", `${RUN} -o "$F"`], STEP),
];

/** A command that runs its words may set any name, so the sets that reach a use are not known. */
const RUNS_ANY = 'run() { "$@"; }';
const FUNCTION = 'g() { npx openapi-typescript a.yaml "$@"; }';

const RUNNER_CASES: readonly CallGraphCase[] = [
  shell(
    "a flag in the place of an output behind a wrapper",
    ["F=-it", RUNS_ANY, `run ${RUN} -o "$F"`],
    ["ci.sh:3"],
  ),
  shell(
    "a flag in the place of an output after a wrapper ran",
    ["F=-it", RUNS_ANY, "run true", `${RUN} -o "$F"`],
    ["ci.sh:4"],
  ),
  shell(
    "a flag in the place of an output of a function behind a wrapper",
    ["F=-it", FUNCTION, RUNS_ANY, 'run g -o "$F"'],
    ["ci.sh:4"],
  ),
  shell(
    "a flag of one of two sets behind a wrapper",
    ["F=-it", "F=x.ts", RUNS_ANY, `run ${RUN} -o "$F"`],
    ["ci.sh:4"],
  ),
  shell(
    "an output of a held path behind a wrapper",
    ["F=x.ts", RUNS_ANY, `run ${RUN} -o "$F"`],
    [],
  ),
  shell("an output of a name from outside behind a wrapper", [RUNS_ANY, `run ${RUN} -o "$F"`], []),
];

const WHOLE_CASES: readonly CallGraphCase[] = [
  shell("a quoted value of a path and a flag", ['F="b.yaml -it"', `${RUN} "$F"`], []),
  shell("a value of words with no flag", ['F="b.yaml x-it"', `${RUN} $F`], []),
  shell("a value with another separator and no flag", ['F="b.yaml:c"; IFS=:', `${RUN} $F`], []),
  shell(
    "a quoted value a function keeps whole",
    ['F="b.yaml -it"', `g() { ${RUN} "$1"; }; g "$F"`],
    [],
  ),
];

/** A wrapper `w.sh` that a file calls with an option and a word the tool does not see. */
const wrapper = (
  name: string,
  { text, call, callers = ["ci.sh:1"] }: { text: string; call: string; callers?: string[] },
): CallGraphCase => ({
  name,
  files: { "package.json": NO_SCRIPTS, "w.sh": `${text}\n`, "ci.sh": `${call}\n` },
  kept: [],
  callers,
  fixedIn: 2,
});
const GEN = "npx openapi-typescript a.yaml";

const OPTION_CASES: readonly CallGraphCase[] = [
  wrapper("a wrapper that may take the option itself", {
    text: `if [ "$1" = -c ]; then shift; fi\n${GEN} "$@"`,
    call: 'bash w.sh -c "$EXTRA"',
  }),
  wrapper("a wrapper that takes its options in a loop", {
    text: `while [ "$1" = -o ]; do shift; done\n${GEN} "$@"`,
    call: 'bash w.sh -o "$EXTRA"',
  }),
  wrapper("a wrapper that passes the last word", {
    text: `${GEN} "\${@: -1}"`,
    call: 'bash w.sh -o "$EXTRA"',
  }),
  wrapper("a wrapper that runs once for each word", {
    text: `for a in "$@"; do ${GEN} "$a"; done`,
    call: 'bash w.sh -o "$EXTRA"',
  }),
  wrapper("a wrapper that runs once for each split word", {
    text: `for a in "$@"; do ${GEN} $a; done`,
    call: 'bash w.sh -o "$EXTRA"',
  }),
  wrapper("a wrapper that passes the option and its value", {
    text: `f() { ${GEN} "$@"; }\nf "$@"`,
    call: 'bash w.sh -o "$OUT"',
    callers: [],
  }),
  wrapper("a wrapper that drops a word before the option", {
    text: `shift; ${GEN} "$@"`,
    call: 'bash w.sh x -o "$OUT"',
    callers: [],
  }),
];

export const HELD_WORD_CASES: readonly CallGraphCase[] = [
  ...SPLIT_CASES,
  ...WHOLE_CASES,
  ...RUNNER_CASES,
  ...OPTION_CASES,
];
