import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of the one reading of writes (ADR-048, sixth review of stage 1;
 * shell-policy/command-writes.ts): a write the tool did not read as one (an element, a quoted
 * declaration, a `${v:=x}`, a `trap` action, an alias, a call through a variable, a builtin a
 * function replaces) left a copy or a literal value exact, and the generator was renamed while
 * bash gave it an old flag. Each now keeps the generator with a step. The `shift` and `set`
 * cases read the same rule of replaced builtins (builtin-replacements.ts): a function that
 * replaces `shift` drops no word, so a caller's old flag reaches the generator.
 */

const GEN = "npx openapi-typescript a.yaml -o a.ts";
const MAIN = { "main.sh": "bash gen.sh x\n" };
const OLD_FLAG_MAIN = { "main.sh": "bash gen.sh -it\n" };
/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");
const ALL = braced("a[@]");
const COPY = 'v="$1"\n';
const ARRAY = 'a=("$@")\n';

/** A case that keeps gen.sh with no caller step. */
const kept = (name: string, files: Readonly<Record<string, string>>): CallGraphCase => ({
  name,
  files,
  kept: ["gen.sh"],
  callers: [],
  fixedIn: 1,
});

const ELEMENT_CASES: readonly CallGraphCase[] = [
  kept("a quoted element name that read sets", {
    "gen.sh": `${ARRAY}read -r 'a[0]' <<< '-it'\n${GEN} "${ALL}"\n`,
    ...MAIN,
  }),
  kept("a bare element name that read sets", {
    "gen.sh": `${ARRAY}read -r a[0] <<< '-it'\n${GEN} "${ALL}"\n`,
    ...MAIN,
  }),
  kept("an element that a default expansion sets", {
    "gen.sh": `${ARRAY}: "${braced("a[1]:=-it")}"\n${GEN} "${ALL}"\n`,
    ...MAIN,
  }),
  kept("an element that a default expansion with no colon sets in an echo", {
    "gen.sh": `${ARRAY}echo "${braced("a[1]=-it")}" > /dev/null\n${GEN} "${ALL}"\n`,
    ...MAIN,
  }),
  kept("a quoted element of declare", {
    "gen.sh": `${ARRAY}declare 'a[0]=-it'\n${GEN} "${ALL}"\n`,
    ...MAIN,
  }),
  kept("a double-quoted element of declare", {
    "gen.sh": `${ARRAY}declare "a[1]=-it"\n${GEN} "${ALL}"\n`,
    ...MAIN,
  }),
  kept("a quoted element of local", {
    "gen.sh": `g() { local a=("$@"); local 'a[1]=-it'; ${GEN} "${ALL}"; }\ng x\n`,
  }),
];

const SCALAR_CASES: readonly CallGraphCase[] = [
  kept("a copy that a quoted declare sets", {
    "gen.sh": `${COPY}declare 'v=-it'\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy that a quoted export sets", {
    "gen.sh": `${COPY}export "v=-it"\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy that a DEBUG trap sets", {
    "gen.sh": `${COPY}trap 'v=-it' DEBUG\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy that an ERR trap sets", {
    "gen.sh": `${COPY}trap 'v=-it' ERR\nfalse\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy that a signal trap sets", {
    "gen.sh": `${COPY}trap 'v=-it' USR1\nkill -USR1 $$\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy that an alias sets", {
    "gen.sh": `${COPY}alias go='v=-it'\nshopt -s expand_aliases\ngo\n${GEN} "$v"\n`,
    ...MAIN,
  }),
  kept("a copy that a function run through a variable sets", {
    "gen.sh": `put() { v=-it; }\nf=put\n${COPY}$f\n${GEN} "$v"\n`,
    ...MAIN,
  }),
];

const LITERAL_CASES: readonly CallGraphCase[] = [
  kept("a literal that a quoted declare sets", {
    "gen.sh": `v=--enum\ndeclare 'v=-it'\n${GEN} "$v"\n`,
  }),
  kept("a literal that a quoted export sets", {
    "gen.sh": `v=--enum\nexport "v=-it"\n${GEN} "$v"\n`,
  }),
  kept("a literal that a DEBUG trap sets", {
    "gen.sh": `v=--enum\ntrap 'v=-it' DEBUG\n${GEN} "$v"\n`,
  }),
  kept("a literal that an alias sets", {
    "gen.sh": `v=--enum\nshopt -s expand_aliases\nalias go='v=-it'\ngo\n${GEN} "$v"\n`,
  }),
  kept("a literal that a function run through a variable sets", {
    "gen.sh": `put() { v=-it; }\nf=put\nv=--enum\n$f\n${GEN} "$v"\n`,
  }),
  kept("a literal of local where a function replaces local", {
    "gen.sh": `local() { :; }\ng() { local v=--enum; ${GEN} "$v"; }\nv=-it\ng\n`,
  }),
];

/** The generator after a `shift` that a caller's old flag reaches unless the shift drops it. */
const SHIFTED = `shift\n${GEN} "$@"\n`;

const SHIFT_CASES: readonly CallGraphCase[] = [
  {
    name: "a shift that a function replaces",
    files: { "gen.sh": `shift() { :; }\n${SHIFTED}`, ...OLD_FLAG_MAIN },
    kept: ["gen.sh"],
    callers: ["main.sh:1"],
    fixedIn: 1,
  },
  {
    name: "a shift that a function of the function keyword replaces",
    files: { "gen.sh": `function shift { :; }\n${SHIFTED}`, ...OLD_FLAG_MAIN },
    kept: ["gen.sh"],
    callers: ["main.sh:1"],
    fixedIn: 1,
  },
  {
    name: "a shift that an eval of written text replaces",
    files: { "gen.sh": `eval 'shift() { :; }'\n${SHIFTED}`, ...OLD_FLAG_MAIN },
    kept: ["gen.sh"],
    callers: ["main.sh:1"],
    fixedIn: 1,
  },
  {
    name: "a shift that enable -n turns off",
    files: { "gen.sh": `enable -n shift\nshift() { :; }\n${SHIFTED}`, ...OLD_FLAG_MAIN },
    kept: ["gen.sh"],
    callers: ["main.sh:1"],
    fixedIn: 1,
  },
  {
    name: "a shift that a sourced file's function replaces",
    files: { "lib.sh": "shift() { :; }\n", "gen.sh": `. ./lib.sh\n${SHIFTED}`, ...OLD_FLAG_MAIN },
    kept: ["gen.sh"],
    // The source may change the parameters itself, so it gets a step beside the caller's.
    callers: ["gen.sh:1", "main.sh:1"],
    fixedIn: 1,
  },
  {
    name: "a set that a function replaces",
    files: {
      "gen.sh": `set() { :; }\nset -- x\n${GEN} "$@"\n`,
      ...OLD_FLAG_MAIN,
    },
    kept: ["gen.sh"],
    callers: ["main.sh:1"],
    fixedIn: 1,
  },
  {
    name: "a shift in a function body after a source of a file the tool reads",
    files: {
      "lib.sh": `g() { ${GEN} "$@"; }\n`,
      "gen.sh": '. ./lib.sh\nf() { shift; g "$@"; }\nf x y\n',
    },
    kept: [],
    callers: [],
    fixedIn: 2,
  },
  {
    name: "a shift in a function body after a source of a file with an alias of shift",
    files: {
      "lib.sh": `alias shift=:\ng() { ${GEN} "$@"; }\n`,
      "gen.sh": '. ./lib.sh\nf() { shift; g "$@"; }\nf -it\n',
    },
    kept: ["lib.sh"],
    callers: ["gen.sh:2", "gen.sh:3"],
    fixedIn: 1,
  },
  {
    name: "a shift in a function body after a source of a file that turns it off",
    files: {
      "lib.sh": `enable -n shift\ng() { ${GEN} "$@"; }\n`,
      "gen.sh": '. ./lib.sh\nf() { shift; g "$@"; }\nf -it\n',
    },
    kept: ["lib.sh"],
    callers: ["gen.sh:2", "gen.sh:3"],
    fixedIn: 1,
  },
  {
    name: "a shift in a function body after a source of a file with a shift function",
    files: {
      "lib.sh": `shift() { :; }\ng() { ${GEN} "$@"; }\n`,
      "gen.sh": '. ./lib.sh\nf() { shift; g "$@"; }\nf -it\n',
    },
    kept: ["lib.sh"],
    callers: ["gen.sh:3"],
    fixedIn: 1,
  },
  {
    name: "a shift in a function body after a source of a file the project does not show",
    files: {
      "lib.sh": `g() { ${GEN} "$@"; }\n`,
      "gen.sh": '. ./lib.sh\n. ./missing.sh\nf() { shift; g "$@"; }\nf -it\n',
    },
    kept: ["lib.sh"],
    callers: ["gen.sh:3", "gen.sh:4"],
    fixedIn: 1,
  },
  {
    name: "a shift in a function body that a function of the text replaces (renames the call)",
    files: { "gen.sh": `shift() { :; }\ng() { shift; ${GEN} "$@"; }\ng -it\n` },
    kept: [],
    callers: [],
    unchanged: { "gen.sh": "g --immutable" },
    fixedIn: 1,
  },
];

/** Controls: writes that change no use, so the rename stays. */
const CONTROL_CASES: readonly CallGraphCase[] = [
  {
    name: "a literal that only an EXIT trap sets (control)",
    files: { "gen.sh": `v=--enum\ntrap 'v=-it' EXIT\n${GEN} "$v"\n` },
    kept: [],
    callers: [],
    fixedIn: 0,
  },
  {
    name: "a program a variable names with a known value beside a function (control)",
    files: { "gen.sh": `put() { v=-it; }\nf=echo\nv=--enum\n$f x\n${GEN} "$v"\n` },
    kept: [],
    callers: [],
    fixedIn: 0,
  },
  {
    // The program the run names may call `die` only, which writes no variable.
    name: "a copy past a program the run names beside functions that write nothing (control)",
    files: {
      "gen.sh": `die() { printf '%s\\n' "$*" >&2; exit 1; }\n${COPY}"$CODEGEN" c.yaml\n${GEN} "$v" || die x\n`,
      ...MAIN,
    },
    kept: [],
    callers: [],
    fixedIn: 0,
  },
  {
    name: "a literal past a program the run names whose value is a builtin that writes",
    files: { "gen.sh": `f=read\nv=--enum\n$f v <<< -it\n${GEN} "$v"\n` },
    kept: ["gen.sh"],
    callers: [],
    fixedIn: 1,
  },
];

export const COMMAND_WRITE_CASES: readonly CallGraphCase[] = [
  ...ELEMENT_CASES,
  ...SCALAR_CASES,
  ...LITERAL_CASES,
  ...SHIFT_CASES,
  ...CONTROL_CASES,
];
