import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the twenty-fourth review: long and nested command arrays with comments,
 * environment-file writes of every form, Makefile automatic variables over split rules and
 * variable prerequisites, just calls that set values, chains of sourced functions that pass
 * their words on, shell globs and `find -exec` runs over many files, and a run of a file the
 * tool cannot name beside many unread files.
 */

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

const files = (size: number, path: (index: number) => string, text: (index: number) => string) =>
  Object.fromEntries(Array.from({ length: size }, (_, index) => [path(index), text(index)]));

const MANIFEST = { devDependencies: { "openapi-typescript": "^7" } };

/** One JSONC file of `size` nested lists with comments, the last one a command. */
const nestedArrays = (size: number) =>
  stepsOf({
    "tools/run.jsonc": `{"cmd": [${numbered(size, (index) => `["a${index}", /* c */ "b"], // x\n`)}["npx", "openapi-typescript", "a.yaml"]]}`,
  });

/** A workflow of `size` steps that write multiline values and printf lines, each run after. */
const envWrites = (size: number) =>
  stepsOf({
    ".github/workflows/a.yml": `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${numbered(
      size,
      (index) =>
        `      - run: |\n          { echo "C${index}<<EOF"; echo "npx openapi-typescript a${index}.yaml"; echo EOF; } >> "$GITHUB_ENV"\n          printf 'D${index}=%s\\n' x | tee -a "$GITHUB_ENV"\n      - run: $C${index}\n`,
    )}`,
  });

/** A Makefile of `size` split rules over variable prerequisites, each recipe reading `$^`. */
const makeSplitRules = (size: number) =>
  stepsOf({
    Makefile: numbered(
      size,
      (index) =>
        `N${index} = x${index}\nt${index}: $(N${index})\nt${index}: \\\n  y\n\tnpx $^ $? $|\n`,
    ),
  });

/** A justfile and `size` package scripts that each set one of its values. */
const justCalls = (size: number) =>
  stepsOf({
    justfile: 'f := "--immutable"\ngen:\n    npx openapi-typescript a.yaml {{f}}\n',
    "package.json": JSON.stringify({
      ...MANIFEST,
      scripts: Object.fromEntries(
        Array.from({ length: size }, (_, index) => [`g${index}`, `just f=-c${index} gen`]),
      ),
    }),
  });

/** A chain of `size` sourced files whose functions pass their words on to the generator. */
const forwardingChain = (size: number) =>
  stepsOf({
    "gen.sh": ". ./s0.sh\nf0 -it\n",
    ...files(
      size,
      (index) => `s${index}.sh`,
      (index) => `. ./s${index + 1}.sh\nf${index}() { f${index + 1} "$@"; }\n`,
    ),
    [`s${size}.sh`]: `f${size}() { npx openapi-typescript a.yaml "$@"; }\n`,
  });

/** One script that pipes `size` globs and runs `size` finds over `size` text files. */
const globRuns = (size: number) =>
  stepsOf({
    "gen.sh": numbered(
      size,
      (index) => `cat ci/c${index}*.txt | sh\nfind ci -name 'd${index}.txt' -exec bash {} \\;\n`,
    ),
    ...files(
      size,
      (index) => `ci/c${index}.txt`,
      () => "npx openapi-typescript a.yaml -it\n",
    ),
  });

/** A run of a file the tool cannot name, beside `size` unread files that name the generator. */
const unknownRuns = (size: number) =>
  stepsOf({
    "gen.sh": 'for f in "$@"; do bash "$f"; done\n',
    ...files(
      size,
      (index) => `notes/n${index}.txt`,
      () => "npx openapi-typescript a.yaml -it\n",
    ),
  });

export const ROUND24_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "nested command arrays with comments": { base: 500, run: nestedArrays },
  "environment-file writes of every form": { base: 125, run: envWrites },
  "Makefile split rules over variable prerequisites": { base: 250, run: makeSplitRules },
  "just calls that set values": { base: 250, run: justCalls },
  "chains of sourced functions that pass their words on": { base: 125, run: forwardingChain },
  "globs and finds that run text files": { base: 250, run: globRuns },
  "a run of any file beside unread files": { base: 250, run: unknownRuns },
};
