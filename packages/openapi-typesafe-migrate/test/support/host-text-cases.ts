import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of text lines in other languages (docs/architecture/migrate-call-graph.md,
 * "Unmodelled text fails closed") and of the words the second review of stage 1 found the graph
 * did not read as exactly as it could. A string literal of a host language is decoded before the
 * shell reads it (host-code-literals.ts); a comment line runs nothing; a copy of a parameter
 * that the graph reads exactly is decided by its callers, as the parameter is.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;
const GEN = 'npx openapi-typescript a.yaml -o a.ts "$@"\n';
/** A backslash and a double quote, as a host string writes a quote inside itself. */
const ESCAPED_QUOTE = '\\"';
/** The words `"-it"` written inside a double-quoted host string. */
const QUOTED_FLAG = `${ESCAPED_QUOTE}-it${ESCAPED_QUOTE}`;
/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");

/** Text lines whose string literals the host decodes before a shell runs them. */
const HOST_STRING_CASES: readonly CallGraphCase[] = [
  {
    // Node gives the shell `bash gen.sh "-it"`: the generator gets `-it`.
    name: "a JavaScript string with escaped quotes around an old flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "run.js": `require("child_process").execSync("bash gen.sh ${QUOTED_FLAG}");\n`,
    },
    kept: ["gen.sh"],
    callers: ["run.js:1"],
    fixedIn: 1,
  },
  {
    name: "a Python string with escaped quotes around an old flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "run.py": `import os\nos.system("bash gen.sh ${QUOTED_FLAG}")\n`,
    },
    kept: ["gen.sh"],
    callers: ["run.py:2"],
    fixedIn: 1,
  },
  {
    name: "a Jenkinsfile step with escaped quotes around an old flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      Jenkinsfile: `node {\n  sh "bash gen.sh ${QUOTED_FLAG}"\n}\n`,
    },
    kept: ["gen.sh"],
    callers: ["Jenkinsfile:2"],
    fixedIn: 1,
  },
  {
    name: "a JSON string with escaped quotes around an old flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "tasks.json": `{"cmd": "bash gen.sh ${QUOTED_FLAG}"}\n`,
    },
    // `cmd` in a JSON file of no known format is only shown.
    kept: [],
    callers: ["tasks.json:1"],
    fixedIn: 3,
  },
  {
    // The sourced function gets `-it` from the decoded string.
    name: "a host string that sources a script and calls its function with a quoted flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'g() { npx openapi-typescript a.yaml -o a.ts "$@"; }\n',
      "run.js": `execSync(". ./gen.sh; g ${QUOTED_FLAG}");\n`,
    },
    kept: ["gen.sh"],
    callers: ["run.js:1"],
    fixedIn: 1,
  },
  {
    // `\'` inside a single-quoted host string is a quote, not the end of the string.
    name: "a single-quoted host string with escaped quotes before the run",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "run.js": "execSync('echo \\'x\\'; bash gen.sh -it');\n",
    },
    kept: ["gen.sh"],
    callers: ["run.js:1"],
    fixedIn: 1,
  },
  {
    // `\x2d` is `-` in JavaScript and two characters in a shell: the string is open.
    name: "a host string with an escape that means another thing in each language",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "run.js": 'execSync("bash gen.sh \\x2dit");\n',
    },
    kept: [],
    callers: ["run.js:1"],
    fixedIn: 1,
  },
  {
    // Ruby fills `#{flags}` at run time; a shell would read it as a comment.
    name: "a Ruby string that interpolates the words of the run",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "run.rb": 'system("bash gen.sh #{flags}")\n',
    },
    kept: [],
    callers: ["run.rb:1"],
    fixedIn: 1,
  },
  {
    name: "a Python triple-quoted string that runs the script with an old flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "run.py": "subprocess.run('''bash gen.sh -it''', shell=True)\n",
    },
    kept: ["gen.sh"],
    callers: ["run.py:1"],
    fixedIn: 1,
  },
];

/** Lines and words that run nothing or give the generator no old flag: no step. */
const NO_STEP_CASES: readonly CallGraphCase[] = [
  {
    name: "a shell comment that holds an old run of the script",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "ci.sh": "# old: bash gen.sh -it\nbash gen.sh\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a Python comment that holds an old run of the script",
    files: {
      "package.json": MANIFEST,
      "gen.sh": GEN,
      "run.py": "# old: bash gen.sh -it\nos.system('bash gen.sh')\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // `s` copies `$1` exactly, and the caller gives `x` there.
    name: "a copy of a parameter that its caller fills with a plain word",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'g() { s="$1"; npx openapi-typescript a.yaml "$s"; }\ng x -it\n',
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a top-level copy of a parameter that the caller fills with a plain word",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 's="$1"\nnpx openapi-typescript a.yaml "$s"\n',
      "ci.sh": "bash gen.sh x -it\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // The generator's parser reads every word after `--` as a positional.
    name: "a parameter after the end of options",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'npx openapi-typescript a.yaml -o a.ts -- "$1"\n',
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // A shell file runs as it is: the words after `$0` are all the `bash -c` script gets.
    name: "an sh -c script whose words are all written",
    files: {
      "package.json": MANIFEST,
      "gen.sh": "bash -ec 'npx openapi-typescript a.yaml \"$1\"' _ x -it\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
];

/** Old flags the tool sees, which keep their treatment wherever they stand. */
const SEEN_FLAG_CASES: readonly CallGraphCase[] = [
  {
    // `$1` after `-o` is a value place, but bash gives the generator `-it` there.
    name: "a seen old flag at the value of an option",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'g() { npx openapi-typescript a.yaml -o "$1"; }\ng -it\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
    fixedIn: 1,
  },
  {
    name: "a copy of a parameter that its caller fills with an old flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'g() { s="$1"; npx openapi-typescript a.yaml "$s"; }\ng -it\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
    fixedIn: 1,
  },
  {
    // `args[1]=-it` writes an element no set of `args` shows: the copy is open, not `"$@"`.
    name: "a copy of the parameters with an element written to an old flag",
    files: {
      "package.json": MANIFEST,
      "tool.sh": `#!/usr/bin/env bash\nargs=("$@")\nargs[1]="-it"\nnpx openapi-typescript a.yaml "${braced("args[@]")}"\n`,
      "ci.sh": "./tool.sh x y\n",
    },
    kept: ["tool.sh"],
    callers: [],
    fixedIn: 1,
  },
  {
    // `r` names `s`, so `r=-it` sets `s`.
    name: "a copy of a parameter that a name reference sets to an old flag",
    files: {
      "package.json": MANIFEST,
      "tool.sh":
        '#!/usr/bin/env bash\ns="$1"\ndeclare -n r=s\nr=-it\nnpx openapi-typescript a.yaml "$s"\n',
      "ci.sh": "./tool.sh x\n",
    },
    kept: ["tool.sh"],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a copy of a parameter that a function sets to an old flag",
    files: {
      "package.json": MANIFEST,
      "tool.sh":
        '#!/usr/bin/env bash\nset_s() { s=-it; }\ns="$1"\nset_s\nnpx openapi-typescript a.yaml "$s"\n',
      "ci.sh": "./tool.sh x\n",
    },
    kept: ["tool.sh"],
    callers: [],
    fixedIn: 1,
  },
  {
    // After `shift 1` the generator reads `-it` as `$1`.
    name: "an sh -c script that shifts its written words onto an old flag",
    files: {
      "package.json": MANIFEST,
      "gen.sh": "bash -ec 'shift 1; npx openapi-typescript a.yaml \"$1\"' _ x -it\n",
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:1"],
    fixedIn: 1,
  },
  {
    // Given one word, bash fails `shift 2` and drops none: the loop reads `-it` (bash 5).
    name: "a loop over the parameters after a shift of more words than a caller passes",
    files: {
      "package.json": MANIFEST,
      "gen.sh":
        'g() { shift 2; for x; do npx openapi-typescript a.yaml -o a.ts "$x"; done; }\ng -it x\ng -it\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:3"],
    fixedIn: 1,
  },
];

export const HOST_TEXT_CASES: readonly CallGraphCase[] = [
  ...HOST_STRING_CASES,
  ...NO_STEP_CASES,
  ...SEEN_FLAG_CASES,
];
