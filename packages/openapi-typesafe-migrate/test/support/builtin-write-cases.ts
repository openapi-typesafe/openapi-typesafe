import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of the seventh review of stage 1 (ADR-048): writes the one reading of
 * writes missed. A write through a name reference whose target the run computes, a quoted
 * `declare "v+=x"`, a `mapfile -C` callback, a case attribute (`declare -l`), the REPLY of
 * `select` and a `${ …; }` substitution, which runs in the current shell, each left a copy or a
 * literal exact while bash gave the generator an old flag. Each now keeps the generator.
 */

const GEN = "npx openapi-typescript a.yaml -o a.ts";
const MAIN = { "main.sh": "bash gen.sh x\n" };
const EMPTY_MAIN = { "main.sh": "bash gen.sh ''\n" };
const UPPER_MAIN = { "main.sh": "bash gen.sh -IT\n" };
/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");
const ALL = braced("a[@]");
const COPY = 'v="$1"\n';

/** A case that keeps gen.sh with no caller step. */
const kept = (name: string, files: Readonly<Record<string, string>>): CallGraphCase => ({
  name,
  files,
  kept: ["gen.sh"],
  callers: [],
  fixedIn: 1,
});

const REFERENCE_CASES: readonly CallGraphCase[] = [
  kept("a copy a function writes through a reference to its argument", {
    "gen.sh": `set_flag() { local -n out=$1; out=-it; }\n${COPY}set_flag v\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy a function writes through a quoted reference to its argument", {
    "gen.sh": `set_flag() { declare -n out="$1"; out=-it; }\n${COPY}set_flag v\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy written through a reference to a computed name", {
    "gen.sh": `t=v\n${COPY}declare -n out=$t\nout=-it\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("an array a function writes through a reference element", {
    "gen.sh": `fill() { local -n out=$1; out[0]=-it; }\na=("$@")\nfill a\n${GEN} "${ALL}"\n`,
    ...MAIN,
  }),
  kept("a copy a function reads into through a reference", {
    "gen.sh": `fill() { local -n out=$1; read -r out <<< '-it'; }\n${COPY}fill v\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a literal written through a reference to it", {
    "gen.sh": `v=--enum\ndeclare -n out=v\nout=-it\n${GEN} "$v"\n`,
  }),
];

const APPEND_CASES: readonly CallGraphCase[] = [
  kept("a copy a quoted declare appends to", {
    "gen.sh": `${COPY}declare "v+=-it"\n${GEN} "$v"\n`,
    ...EMPTY_MAIN,
  }),
  kept("a copy a quoted export appends to", {
    "gen.sh": `${COPY}export 'v+=-it'\n${GEN} "$v"\n`,
    ...EMPTY_MAIN,
  }),
  kept("a copy a quoted readonly appends to", {
    "gen.sh": `${COPY}readonly "v+=-it"\n${GEN} "$v"\n`,
    ...EMPTY_MAIN,
  }),
  kept("a local copy a quoted local appends to", {
    "gen.sh": `g() { local v="$1"; local 'v+=-it'; ${GEN} "$v"; }\ng ''\n`,
  }),
  kept("a literal a quoted export appends a word to", {
    "gen.sh": `v=--enum\nexport 'v+= -it'\n${GEN} $v\n`,
  }),
];

const RUN_CASES: readonly CallGraphCase[] = [
  kept("a copy a mapfile callback function writes", {
    "gen.sh": `put() { v=-it; }\n${COPY}mapfile -t -C put -c 1 lines <<< 'x'\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a literal a readarray callback text writes", {
    "gen.sh": `v=--enum\nreadarray -C 'v=-it; :' -c 1 lines <<< 'x'\n${GEN} "$v"\n`,
  }),
  kept("a copy a function substitution writes", {
    "gen.sh": `${COPY}echo "${braced(" v=-it; ")}" > /dev/null\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy a value substitution writes", {
    "gen.sh": `${COPY}w=${braced("| v=-it; REPLY=1; ")}\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a literal a function substitution writes", {
    "gen.sh": `v=--enum\n: ${braced(" v=-it; ")}\n${GEN} "$v"\n`,
  }),
];

const ATTRIBUTE_CASES: readonly CallGraphCase[] = [
  kept("a literal a lowercase attribute changes", {
    "gen.sh": `declare -l v\nv=-IT\n${GEN} "$v"\n`,
  }),
  kept("a literal a lowercase declaration changes", {
    "gen.sh": `declare -l v=-IT\n${GEN} "$v"\n`,
  }),
  kept("a copy into a lowercase variable", {
    "gen.sh": `typeset -l v\n${COPY}${GEN} "$v"\n`,
    ...UPPER_MAIN,
  }),
  kept("a local lowercase copy of an argument", {
    "gen.sh": `g() { local -l v="$1"; ${GEN} "$v"; }\ng --IMMUTABLE-TYPES\n`,
  }),
  kept("a literal set again after a lowercase attribute", {
    "gen.sh": `v=-IT\ndeclare -l v\nv=$v\n${GEN} "$v"\n`,
  }),
];

const SELECT_CASES: readonly CallGraphCase[] = [
  kept("a copy in REPLY that select reads", {
    "gen.sh": `REPLY="$1"\nselect x in a; do break; done <<< '-it' 2> /dev/null\n${GEN} "$REPLY"\n`,
    ...MAIN,
  }),
  kept("a literal in REPLY that select reads", {
    "gen.sh": `REPLY=--enum\nselect x in a; do break; done <<< '-it' 2> /dev/null\n${GEN} "$REPLY"\n`,
  }),
];

/** Controls: attributes and references that change no use, so the rename stays. */
const CONTROL_CASES: readonly CallGraphCase[] = [
  {
    name: "a literal beside a reference to another name (control)",
    files: { "gen.sh": `w=x\ndeclare -n out=w\nout=-it\nv=--enum\n${GEN} "$v"\n` },
    kept: [],
    callers: [],
    fixedIn: 0,
  },
  {
    name: "a literal beside a lowercase variable (control)",
    files: { "gen.sh": `declare -l w=-IT\nv=--enum\n${GEN} "$v"\n` },
    kept: [],
    callers: [],
    fixedIn: 0,
  },
  {
    name: "a literal beside a mapfile with no callback (control)",
    files: { "gen.sh": `v=--enum\nmapfile -t lines <<< 'x'\n${GEN} "$v"\n` },
    kept: [],
    callers: [],
    fixedIn: 0,
  },
];

export const BUILTIN_WRITE_CASES: readonly CallGraphCase[] = [
  ...REFERENCE_CASES,
  ...APPEND_CASES,
  ...RUN_CASES,
  ...ATTRIBUTE_CASES,
  ...SELECT_CASES,
  ...CONTROL_CASES,
];
