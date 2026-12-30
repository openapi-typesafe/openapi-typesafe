import type { CallGraphCase } from "./call-graph-cases.js";

/**
 * The acceptance cases of flag places (docs/architecture/migrate-call-graph.md, "Flag places"):
 * a word the tool does not see needs a step only where it may be an old flag, at a place where
 * the generator takes one, in a command known to run the generator. Their shapes come from the
 * steps the third review of stage 1 found on real repositories; the texts are written here.
 */

const MANIFEST = `${JSON.stringify({ devDependencies: { "openapi-typescript": "^7" } })}\n`;
const RUN_SCRIPT = `${JSON.stringify({ scripts: { gen: "bash gen.sh" } })}\n`;
/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");

/** Words that cannot be a flag, or stand where the generator takes none: no step. */
const NO_STEP_CASES: readonly CallGraphCase[] = [
  {
    // An array of names joined with another IFS leaves the tool unsure what `$TOOL` runs; no
    // value the file gives it names the generator, so nothing is renamed there.
    name: "a program whose values name no generator, fed copies of the words",
    files: {
      "package.json": MANIFEST,
      "bind.sh": [
        "#!/usr/bin/env bash",
        'TOOL="protoc"',
        "LANGS=(go typescript)",
        `usage() { echo "$(IFS="|"; echo "${braced("LANGS[*]")}")"; }`,
        `build() { dir="${braced("1")}"; "${braced("TOOL")}" -I="${braced("dir")}" api.proto; }`,
        'step="build"',
        `"${braced("step")}" "$2"`,
        "",
      ].join("\n"),
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // `$(MAKE)` is a variable that make sets at run time; its words are goals it picks from the
    // changed files, and no value the file gives it names the generator.
    name: "a one-shell recipe that runs $(MAKE) with goals it computes",
    files: {
      "package.json": MANIFEST,
      Makefile: [
        "SHELL := bash",
        ".ONESHELL:",
        "gen:",
        "\tnpx openapi-typescript a.yaml -o a.ts",
        "changed:",
        '\tgoals=""',
        '\tpick() { goals="$$goals $$*"; }',
        "\twhile read -r f; do",
        '\t\tcase "$$f" in api/*) pick gen ;; esac',
        "\tdone < <(git diff --name-only)",
        "\tfor g in $$goals; do $(MAKE) -s $$g; done",
        "",
      ].join("\n"),
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a document that names the script in prose and in code spans with no words",
    files: {
      "package.json": RUN_SCRIPT,
      "gen.sh": '#!/bin/bash\nnpx openapi-typescript a.yaml "$1" -o a.ts\n',
      "docs/setup.md":
        "Refresh the types (`bash gen.sh`) first.\n\nThe `gen` script runs `gen.sh`.\n",
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a script whose copy of its first word is the spec",
    files: {
      "package.json": MANIFEST,
      "gen.sh": `#!/bin/bash\nspec="${braced("1:?give a spec")}"\nnpx openapi-typescript "$spec" --output out.ts\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a script whose copy of its first word with a default URL is the spec",
    files: {
      "package.json": MANIFEST,
      "gen.sh": `#!/bin/bash\nspec="${braced("1:-https://example.org/api.yaml")}"\nnpx openapi-typescript "$spec" -o a.ts\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a function whose copies are the spec and the output, called with paths",
    files: {
      "package.json": MANIFEST,
      "gen.sh": [
        "#!/bin/bash",
        'types() { local in="$1"; local out="$2"; npx openapi-typescript "$in" --output "$out"; }',
        'work="$(mktemp -d)"',
        'types "$work/api.json" "$work/api.ts"',
        "",
      ].join("\n"),
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a loop that calls a function with each spec and a computed output",
    files: {
      "package.json": MANIFEST,
      "gen.sh": [
        "#!/bin/bash",
        `one() { local in="$1"; local out="$2"; npx openapi-typescript "${braced("in")}" -o "${braced("out")}"; }`,
        "for in in specs/*.yaml; do",
        '  one "$in" "types/$(basename "$in" .yaml).ts"',
        "done",
        "",
      ].join("\n"),
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a package script whose sh -c text reads its first word inside a path",
    files: {
      "package.json": `${JSON.stringify({
        devDependencies: { "openapi-typescript": "^7" },
        scripts: {
          types: `sh -c 'for f in api/*.yaml; do openapi-typescript "$f" -o "${braced("1:-out")}/$(basename "$f" .yaml).ts"; done' types`,
        },
      })}\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    name: "a script that reads its first word only inside file names",
    files: {
      "package.json": MANIFEST,
      "gen.sh": '#!/bin/bash\nnpx openapi-typescript "specs/$1.yaml" -o "out/$1.ts"\n',
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // Bash 5: the generator gets `specs/two.yaml`; a word that starts with `specs/` is no flag.
    name: "a copy glued after a folder, beside an old flag its caller writes",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'second="$2"\nnpx openapi-typescript a.yaml -o a.ts "specs/$second.yaml"\n',
      "main.sh": "bash gen.sh one two -it\n",
    },
    kept: [],
    callers: [],
    unchanged: { "main.sh": "bash gen.sh one two -it" },
    fixedIn: 1,
  },
  {
    // The words of `npm run types -- "$d"` become the output folder of the `sh -c` text.
    name: "a package script that passes a computed folder to a script whose $1 is an output",
    files: {
      "package.json": `${JSON.stringify({
        devDependencies: { "openapi-typescript": "^7" },
        scripts: {
          types: `sh -c 'openapi-typescript a.yaml -o "${braced("1:-out")}/a.ts"' types`,
          "types:check": `sh -c 'd=$(mktemp -d) && npm run types -- "$d"' check`,
        },
      })}\n`,
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // The loop's `shift` moves the words, but they end in the spec's place and in `-o`'s value.
    name: "a script that reads its options in a loop into the spec and the output",
    files: {
      "package.json": MANIFEST,
      "gen.sh": [
        "#!/usr/bin/env bash",
        'spec=""; out="gen"',
        'while [ "$#" -gt 0 ]; do',
        '  case "$1" in',
        `    --spec) shift; spec="${braced("1:-")}" ;;`,
        `    --out) shift; out="${braced("1:-")}" ;;`,
        '    *) echo "unknown: $1"; exit 1 ;;',
        "  esac",
        "  shift",
        "done",
        'npx openapi-typescript "$spec" -o "$out/types.ts"',
        "",
      ].join("\n"),
    },
    kept: [],
    callers: [],
    fixedIn: 1,
  },
  {
    // Every set of `want` that reaches the call starts with a folder: no flag wherever it goes.
    name: "a caller whose variable is set to a path, passed through two scripts",
    files: {
      "package.json": MANIFEST,
      "tool.sh": `#!/usr/bin/env bash\nargs=("$@")\nargs[0]="/tmp/in.json"\nnpx openapi-typescript "${braced("args[@]")}"\n`,
      "make-api.sh": `#!/usr/bin/env bash\nout="${braced("2:-out/api.ts")}"\n./tool.sh - -o "$out"\n`,
      "check.sh":
        '#!/usr/bin/env bash\nwant="build/api.ts"\nif [ -n "$CI" ]; then want="ci/api.ts"; fi\n./make-api.sh api.json "$want"\n',
    },
    kept: ["tool.sh"],
    callers: [],
    fixedIn: 1,
  },
];

/** Words that may be an old flag at a flag place, and old flags the tool sees: a step. */
const STEP_CASES: readonly CallGraphCase[] = [
  {
    // The copy is read as `$1` exactly, so it is decided as `"$1"` is: renamed, with a step for
    // the callers the tool cannot see.
    name: "a copy of the first word after the spec, from callers the tool cannot see",
    files: {
      "package.json": MANIFEST,
      "gen.sh": '#!/bin/bash\nf="$1"\nnpx openapi-typescript a.yaml "$f"\n',
    },
    kept: [],
    callers: ["gen.sh:3"],
    fixedIn: 1,
  },
  {
    // Bash 5: an unquoted `$1` of "a.yaml -it" gives the generator two words.
    name: "an unquoted first word at the spec's place, which may hold several words",
    files: {
      "package.json": MANIFEST,
      "gen.sh": "#!/bin/bash\nnpx openapi-typescript $1 -o a.ts\n",
    },
    kept: [],
    callers: ["gen.sh:2"],
    fixedIn: 1,
  },
  {
    // A seen old flag keeps its treatment wherever it stands: here it is renamed.
    name: "an old flag a caller writes at the spec's place",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'f() { npx openapi-typescript "$1" "$2" -o a.ts; }\nf -it a.yaml\n',
    },
    kept: [],
    callers: [],
    unchanged: { "gen.sh": "f --immutable a.yaml" },
    fixedIn: 1,
  },
  {
    // One value of the variable names the generator, which the tool renames there.
    name: "a variable that may run the generator, with callers the tool cannot see",
    files: {
      "package.json": MANIFEST,
      "gen.sh": [
        "#!/bin/bash",
        'if [ -n "$CI" ]; then GEN="npx openapi-typescript"; else GEN="other"; fi',
        'f() { $GEN a.yaml "$1"; }',
        'f "$@"',
        "",
      ].join("\n"),
    },
    kept: [],
    callers: ["gen.sh:4"],
    fixedIn: 1,
  },
  {
    // Bash 5: the generator gets `--redoc=conf/redocly.yaml`; a `/` after an expansion rules
    // out no old flag, since a caller may write the `--name=` start.
    name: "a word glued to a path, whose caller writes an old flag with its value",
    files: {
      "package.json": MANIFEST,
      "gen.sh": 'f() { npx openapi-typescript a.yaml "$1/redocly.yaml"; }\nf --redoc=conf\n',
    },
    kept: ["gen.sh"],
    callers: ["gen.sh:2"],
    unchanged: { "gen.sh": "f --redoc=conf" },
    fixedIn: 1,
  },
  {
    // npm appends `"$X"` after the spec, where the generator takes flags.
    name: "a package script that passes a word it computes to the generator's flags",
    files: {
      "package.json": `${JSON.stringify({
        devDependencies: { "openapi-typescript": "^7" },
        scripts: { gen: "openapi-typescript a.yaml", ci: 'npm run gen -- "$X"' },
      })}\n`,
    },
    kept: [],
    callers: ["package.json:1"],
    fixedIn: 1,
  },
  {
    name: "a document whose code span passes an old flag",
    files: {
      "package.json": RUN_SCRIPT,
      "gen.sh": '#!/bin/bash\nnpx openapi-typescript a.yaml "$1" -o a.ts\n',
      "README.md": "Run `bash gen.sh -it` for read-only types.\n",
    },
    // A document runs nothing: it keeps no name, and its reader gets the step.
    kept: [],
    callers: ["README.md:1"],
    fixedIn: 3,
  },
];

export const FLAG_PLACE_CASES: readonly CallGraphCase[] = [...NO_STEP_CASES, ...STEP_CASES];
