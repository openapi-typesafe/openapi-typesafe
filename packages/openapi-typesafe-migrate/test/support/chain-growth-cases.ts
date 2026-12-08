import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Chains that the tenth review round read with no count that changes the answer: the scripts
 * that source each other up to one that reads `$0`, a value that joins many references, dotenv
 * files, Makefile `$(eval …)` lines, `pushd` and `popd`, `set -e` lists, `$GITHUB_PATH` writes
 * and Dockerfile stages that each add to PATH. Each stays linear in its length.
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
};
