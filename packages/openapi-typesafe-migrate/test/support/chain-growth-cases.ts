import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Chains that the tenth review round read with no count that changes the answer: the scripts
 * that source each other up to one that reads `$0`, a value that joins many references, dotenv
 * files, Makefile `$(eval …)` lines, `pushd` and `popd`, `set -e` lists, `$GITHUB_PATH` writes
 * and Dockerfile stages that each add to PATH; and those of the twelfth round: sourced scripts
 * of any depth, stages from a known image, recursive make values and loops that pass a value
 * round. Each stays linear in its length.
 */

const USE = "npx openapi-typescript a.yaml $FLAGS -it";
const WORKFLOW = ".github/workflows/a.yml";

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => `${line(index)}\n`).join("");

/** `size` scripts that each source the next; the last sources a file by `$0`. */
const zeroChain = (size: number) =>
  stepsOf({
    "a.sh": ". ./s0.sh\n",
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `s${index}.sh`,
        index + 1 < size
          ? `. ./s${index + 1}.sh\n`
          : 'FLAGS=--a\n. "$(dirname "$0")/lib.sh"\ngen\n',
      ]),
    ),
    "lib.sh": `gen() { ${USE}; }\n`,
  });

/** One value that joins `size` references, each to a name set before it. */
const joinedReferences = (size: number) =>
  stepsOf({
    "gen.sh": `${numbered(size, (index) => `B${index}=--a${index}`)}FLAGS="${numbered(
      size,
      (index) => `\${B${index}}`,
    ).replaceAll("\n", " ")}"\n${USE}\n`,
  });

/** A dotenv file of `size` entries that each hold the generator, which no shell sources. */
const dotenvLines = (size: number) =>
  stepsOf({
    ".env": numbered(size, (index) => `K${index}=npx openapi-typescript a${index}.yaml -it`),
  });

/** A sourced dotenv file of `size` entries that each name the one before. */
const dotenvReferences = (size: number) =>
  stepsOf({
    ".env": `${numbered(size, (index) => `K${index + 1}=\${K${index}}`)}GEN="npx openapi-typescript"\n`,
    "gen.sh": `. ./.env\n$GEN a.yaml $K${size}\n`,
  });

/** A Makefile of `size` `$(eval …)` lines, each a value a recipe line reads. */
const evalLines = (size: number) =>
  stepsOf({
    Makefile: `${numbered(size, (index) => `$(eval F${index} := --a${index})`)}gen:\n${numbered(
      size,
      (index) => `\tnpx openapi-typescript a.yaml $(F${index}) -it`,
    )}`,
  });

/** `size` pairs of `pushd` and `popd`, each with a bare generator name between them. */
const pushdPairs = (size: number) =>
  stepsOf({
    "gen.sh": `export PATH=bin:$PATH\n${numbered(size, (index) => `pushd d${index}\nopenapi-typescript a.yaml -it\npopd`)}`,
  });

/** `size` branches that end with `false` under `set -e`, each before a use. */
const errexitBranches = (size: number) =>
  stepsOf({
    "gen.sh": `set -e\nFLAGS=--a\n${numbered(size, (index) => `if [ "$${index}" ]; then FLAGS=$${index}; false; fi\n${USE}`)}`,
  });

/** `size` steps that each write the same folder to `$GITHUB_PATH`, then a bare name. */
const pathWrites = (size: number) =>
  stepsOf({
    [WORKFLOW]: `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${numbered(
      size,
      () => '      - run: echo "$HOME/.local/bin" >> $GITHUB_PATH',
    )}      - run: openapi-typescript a.yaml -it\n`,
  });

/** A chain of `size` Dockerfile stages that each add to PATH, then a bare name. */
const dockerPathChain = (size: number) =>
  stepsOf({
    Dockerfile: `FROM node AS s0\n${numbered(
      size,
      (index) => `FROM s${index} AS s${index + 1}\nENV PATH=/app/node_modules/.bin:$PATH`,
    )}RUN openapi-typescript a.yaml -it\n`,
  });

/** `size` scripts that each source the next; the last sets the flags the first uses. */
const sourceChain = (size: number) =>
  stepsOf({
    "a.sh": `. ./s0.sh\n${USE}\n`,
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `s${index}.sh`,
        index + 1 < size ? `. ./s${index + 1}.sh\n` : "FLAGS=--alphabetize\n",
      ]),
    ),
  });

/** A chain of `size` stages from a known image, each with a default the build may replace. */
const dockerKnownChain = (size: number) =>
  stepsOf({
    Dockerfile: `FROM node:20 AS s0\n${numbered(
      size,
      (index) => `FROM s${index} AS s${index + 1}\nARG A${index}=x\nRUN ${USE}`,
    )}`,
  });

/** A Makefile chain of `size` recursive values, the last of which the recipe uses. */
const makeRecursiveChain = (size: number) =>
  stepsOf({
    Makefile:
      `V0 := --alphabetize\n${numbered(size, (index) => `V${index + 1} = $(V${index})`)}` +
      `gen:\n\tnpx openapi-typescript a.yaml $(V${size}) -it\n`,
  });

/** A Makefile chain of `size` variables that each run the one before, used at its end. */
const makeProgramChain = (size: number) =>
  stepsOf({
    Makefile:
      `P0 := openapi-typescript\n${numbered(size, (index) => `P${index + 1} := $(P${index})`)}` +
      `gen:\n\tnpx $(P${size}) a.yaml -it\n\t$(P${size}) b.yaml -it\n`,
  });

/**
 * A chain of `size` recursive program variables, used by `size` recipe lines: each value is read
 * once for all the lines that see the same values, not once per line (review round 13: 35 s at
 * 2,000 lines of a chain 2,000 deep).
 */
const makeRecursiveProgramUses = (size: number) =>
  stepsOf({
    Makefile:
      `P0 = npx openapi-typescript\n${numbered(size, (index) => `P${index + 1} = $(P${index})`)}` +
      `gen:\n${numbered(size, (index) => `\t$(P${size}) a${index}.yaml -it`)}`,
  });

/** The same chain with each variable set in both branches of a conditional. */
const makeBranchingChain = (size: number) =>
  stepsOf({
    Makefile: `P0 := openapi-typescript\n${numbered(
      size,
      (index) =>
        `ifdef X${index}\nP${index + 1} := $(P${index})\nelse\nP${index + 1} := $(P${index})\nendif`,
    )}gen:\n\tnpx $(P${size}) a.yaml -it\n`,
  });

/** A chain of recursive values, each set before the one it runs. */
const makeReverseChain = (size: number) =>
  stepsOf({
    Makefile:
      `${numbered(size, (index) => `P${index} = $(P${index + 1})`)}P${size} = openapi-typescript\n` +
      "gen:\n\tnpx $(P0) a.yaml -it\n",
  });

/** A chain of recursive values in both branches of a conditional, each set before its value. */
const makeReverseBranchingChain = (size: number) =>
  stepsOf({
    Makefile: `${numbered(
      size,
      (index) =>
        `ifdef X${index}\nP${index} = $(P${index + 1})\nelse\nP${index} = $(P${index + 1})\nendif`,
    )}P${size} = openapi-typescript\ngen:\n\tnpx $(P0) a.yaml -it\n`,
  });

/** A loop that passes a value round `size` names, then the generator with it. */
const loopRing = (size: number) =>
  stepsOf({
    "gen.sh":
      "F0=--alphabetize\nfor i in 1 2; do\n" +
      numbered(size, (index) => `  F${index + 1}=$F${index}`) +
      `  F0=$F${size}\ndone\nnpx openapi-typescript a.yaml $F0 -it\n`,
  });

export const CHAIN_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a chain of sourced scripts up to a `$0` source": { base: 250, run: zeroChain },
  "a value that joins many references": { base: 500, run: joinedReferences },
  "a dotenv file of many generator entries": { base: 500, run: dotenvLines },
  "a sourced dotenv file of chained references": { base: 500, run: dotenvReferences },
  "a Makefile of many eval lines": { base: 250, run: evalLines },
  "pushd and popd pairs each around a bare name": { base: 250, run: pushdPairs },
  "branches that end with false under set -e": { base: 250, run: errexitBranches },
  "steps that each write the same PATH folder": { base: 250, run: pathWrites },
  "a chain of Dockerfile stages that each add to PATH": { base: 250, run: dockerPathChain },
  "a chain of sourced scripts that sets the flags": { base: 250, run: sourceChain },
  "a chain of Dockerfile stages from a known image": { base: 500, run: dockerKnownChain },
  "a Makefile chain of recursive values": { base: 250, run: makeRecursiveChain },
  "a Makefile chain of program variables": { base: 250, run: makeProgramChain },
  "a Makefile chain of recursive program variables used by many lines": {
    base: 250,
    run: makeRecursiveProgramUses,
  },
  "a Makefile chain of program variables in conditionals": { base: 250, run: makeBranchingChain },
  "a Makefile chain of program variables set before use": { base: 250, run: makeReverseChain },
  "a Makefile chain of conditional program variables set before use": {
    base: 250,
    run: makeReverseBranchingChain,
  },
  "a loop that passes a value round many names": { base: 250, run: loopRing },
};
