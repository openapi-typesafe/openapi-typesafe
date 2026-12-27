/**
 * Projects whose generator reads its caller's words through a form that is no plain `"$@"`
 * (docs/architecture/migrate-call-graph.md, "One reading of words" and "A line is read whole"),
 * from the third review of stage 1 and the independent review beside it. Each runs in bash 5
 * before and after the migration; `isRenamed` says the design renames the run.
 */

export interface WordReadingCase {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  /** The command line bash 5 runs in the project's folder. */
  readonly run: string;
  readonly environment?: Readonly<Record<string, string>>;
  /** Whether the migration renames the run (a step may still name a word it cannot read). */
  readonly isRenamed?: boolean;
}

const GEN = "npx openapi-typescript a.yaml";
const FORWARD = `${GEN} "$@"\n`;
const script = (text: string) => ({ "gen.sh": text });

/** A parameter copied into a variable before a `shift` (review 3, point 1). */
const COPIES: readonly WordReadingCase[] = [
  { name: "a local copy of $1 before a shift", text: `local s="$1"; shift; ${GEN} "$s" "$@"` },
  { name: "a copy with a default", text: `local o="\${2:-}"; ${GEN} "$o"` },
  { name: "a copy of a default without a colon", text: `o=\${1-x}; shift; ${GEN} "$o"` },
  { name: "an array of the words", text: `args=("$@"); shift; ${GEN} "\${args[@]}"` },
  { name: "a string of the words", text: `a="$*"; shift; ${GEN} $a` },
  { name: "a loop over the words", text: `for x in "$@"; do ${GEN} "$x"; done` },
  { name: "a loop with no list", text: `shift; for x; do ${GEN} "$x"; done` },
  { name: "two sets in a branch", text: `s=$1; [ -n "$X" ] && s=$2; ${GEN} "$s"` },
  { name: "a printf -v of $2", text: `printf -v f %s "$2"; ${GEN} $f` },
  { name: "a copy set in another function", text: `s=$2; h; ${GEN} "$s"` },
].map(({ name, text }) => ({
  name,
  files: script(`h() { s=$1; }\ng() { ${text}; }\ng x -it\n`),
  run: "bash gen.sh",
  environment: { X: "1" },
}));

/** Parameter forms that are no plain `$N` (independent review, H1). */
const FORMS: readonly WordReadingCase[] = [
  { name: `a \${1:+"$@"}`, text: `${GEN} \${1:+"$@"}`, call: "g -it" },
  { name: `a "\${1:-$2}"`, text: `${GEN} "\${1:-$2}"`, call: "g '' -it" },
  { name: `a "\${2:-$1}"`, text: `${GEN} "\${2:-$1}"`, call: "g -it" },
  { name: `a \${1:+-it}`, text: `${GEN} \${1:+-it}`, call: "g x" },
  { name: `a "\${1:1}"`, text: `${GEN} "\${1:1}"`, call: "g x-it" },
  { name: `a \${@:+-it}`, text: `${GEN} \${@:+-it}`, call: "g x" },
].map(({ name, text, call }) => ({
  name,
  files: script(`g() { ${text}; }\n${call}\n`),
  run: "bash gen.sh",
}));

/** A `shift` or `set` in a subshell or a second shell (independent review, H2 and M1). */
const FRAMES: readonly WordReadingCase[] = [
  {
    name: "a shift in the function's subshell",
    files: script(`g() { ( shift; ${GEN} "$1" ); }\ng x -it\n`),
    run: "bash gen.sh",
  },
  {
    name: "a shift in a subshell around another",
    files: script(`g() { ( shift; ( ${GEN} "$1" ) ); }\ng x -it\n`),
    run: "bash gen.sh",
  },
  {
    name: "a script's subshell",
    files: script(`( shift; ${GEN} "$1" )\n`),
    run: "bash gen.sh x -it",
  },
  {
    name: "a set in a subshell",
    files: script(`( set -- -it; ${GEN} "$@" )\n`),
    run: "bash gen.sh",
  },
  {
    name: "a shift in bash -c",
    files: script(`bash -c 'shift; ${GEN} "$1"' _ x -it\n`),
    run: "bash gen.sh",
  },
  {
    name: "a set in bash -c",
    files: script(`bash -c 'set -- "$2"; ${GEN} "$1"' _ x -it\n`),
    run: "bash gen.sh",
  },
  {
    name: "a bash -c inside another",
    files: script(`bash -c 'bash -c '"'"'${GEN} "$1"'"'"' _ "$2"' _ x -it\n`),
    run: "bash gen.sh",
  },
];

/** Calls that pass words no command writes after them (independent review, old silent cases). */
const APPENDED: readonly WordReadingCase[] = [
  {
    name: "a use of an alias",
    files: script(`shopt -s expand_aliases\ng() { ${GEN} "$2"; }\nalias h='g x'\nh -it\n`),
    run: "bash gen.sh",
  },
  {
    name: "a source with no words in a function",
    files: { "lib.sh": FORWARD, "gen.sh": "f() { . ./lib.sh; }\nf -it\n" },
    run: "bash gen.sh",
  },
  {
    name: "a source of a variable's file with words",
    files: { "lib.sh": FORWARD, "gen.sh": 'L=./lib.sh\n. "$L" -it\n' },
    run: "bash gen.sh",
  },
  {
    name: "a script piped into a shell",
    files: { "lib.sh": FORWARD, "gen.sh": "/bin/cat lib.sh | bash -s -- -it\n" },
    run: "bash gen.sh",
  },
  {
    name: "a generator in $( ) of a sourced function",
    files: { "lib.sh": `f() { x=$(${GEN} "$@"); echo "$x"; }\n`, "gen.sh": ". ./lib.sh\nf -it\n" },
    run: "bash gen.sh",
  },
];

/** A `from 1` slot after an unproven piece, and positions past the cap (points 2 and 3). */
const POSITIONS: readonly WordReadingCase[] = [
  {
    name: "a forward after an unquoted variable",
    files: script(`f() { ${FORWARD}}\ng() { f $EXTRA "\${@:2}"; }\ng x --alphabetize\n`),
    run: "bash gen.sh",
    isRenamed: true,
  },
  {
    name: "a forward before a written flag",
    files: script(`f() { ${FORWARD}}\ng() { f "$@" --alphabetize; }\ng x\n`),
    run: "bash gen.sh",
    isRenamed: true,
  },
  {
    name: "a fifth position",
    files: script(
      'f() { npx openapi-typescript "$1" "$2" "$3" "$4" "$5"; }\nf a.yaml -o b.ts --enum x -it\n',
    ),
    run: "bash gen.sh",
  },
];

export const WORD_READING_CASES: readonly WordReadingCase[] = [
  ...COPIES,
  ...FORMS,
  ...FRAMES,
  ...APPENDED,
  ...POSITIONS,
];

/** A text no front-end models that runs the script with words the line does not show. */
export interface TextLineCase {
  readonly name: string;
  readonly path: string;
  readonly text: string;
}

/** Text lines that continue a quoted run or name the script twice (independent review, H3, H4). */
export const TEXT_LINE_CASES: readonly TextLineCase[] = [
  { name: "a Python concatenation", path: "run.py", text: "os.system('bash gen.sh ' + flags)\n" },
  { name: "a Python % format", path: "run.py", text: "os.system('bash gen.sh %s' % flags)\n" },
  { name: "a Python format call", path: "run.py", text: "os.system('bash gen.sh {}'.format(f))\n" },
  { name: "a Python f-string", path: "run.py", text: "os.system(f'bash gen.sh {flags}')\n" },
  {
    name: "a JavaScript join",
    path: "run.js",
    text: "execSync('bash gen.sh ' + process.argv.slice(2).join(' '));\n",
  },
  { name: "a Jenkinsfile concatenation", path: "Jenkinsfile", text: "sh 'bash gen.sh ' + flags\n" },
  {
    name: "a comment that names the script",
    path: "run.js",
    text: "execSync('bash gen.sh -it'); // uses #gen.sh\n",
  },
  {
    name: "a Python comment that names the script",
    path: "run.py",
    text: "os.system('bash gen.sh -it')  # runs gen.sh\n",
  },
  {
    name: "a first quote that only names the script",
    path: "run.py",
    text: "print('gen.sh'); os.system('bash gen.sh -it')\n",
  },
];
