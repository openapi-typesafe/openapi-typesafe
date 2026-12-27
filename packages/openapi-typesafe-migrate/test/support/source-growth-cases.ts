import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Scripts that source project files (`. ./.env`). Each file is read once per project and
 * folder list, and what it leaves at its end is kept, so many sources of one file, many
 * scripts that source one file and a chain of sources stay linear in the bytes read.
 */

const USE = "npx openapi-typescript a.yaml $FLAGS -it";
/** The names the shared file sets, so each source gives that many sets. */
const SHARED_NAMES = 20;

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => `${line(index)}\n`).join("");

const SHARED_ENV = `${numbered(SHARED_NAMES, (index) => `V${index}=x${index}`)}FLAGS=-x\n`;

/** One script that sources one file `size` times, with a use after each source. */
const sourcesOfOneFile = (size: number) =>
  stepsOf({ "gen.sh": numbered(size, () => `. ./.env\n${USE}`) }, { ".env": SHARED_ENV });

/** `size` scripts in their own folders that each source the project's one file. */
const scriptsOfOneFile = (size: number) =>
  stepsOf(
    Object.fromEntries(
      Array.from({ length: size }, (_, index) => [`s${index}/gen.sh`, `. ./.env\n${USE}\n`]),
    ),
    { ".env": SHARED_ENV },
  );

/** A file of `size` sets, sourced once. */
const largeSourcedFile = (size: number) =>
  stepsOf(
    { "gen.sh": `. ./.env\n${USE}\n` },
    { ".env": `${numbered(size, (index) => `V${index}=x${index}`)}FLAGS=-x\n` },
  );

/**
 * `size` files that each set a name and source the next; the script sources the first. Past
 * the depth the tool reads, the chain is code it does not read: one step.
 */
const sourceChain = (size: number) => {
  const files = Object.fromEntries(
    Array.from({ length: size }, (_, index) => {
      return [`c${index}.env`, `V${index}=1\n. ./c${index + 1}.env\n`];
    }),
  );
  return stepsOf({ "gen.sh": `. ./c0.env\n${USE}\n`, ...files, [`c${size}.env`]: "FLAGS=-x\n" });
};

/** A file of `size` names and the flags, as the review's growth forms write it. */
const namesFile = (size: number) => `${numbered(size, (index) => `V${index}=x${index}`)}FLAGS=-x\n`;

/**
 * `size` sources of a file of `size` names, each with a use: a source that copied the file's
 * names into the script cost sources × names and ran out of memory at 8,000 (review round 7).
 */
const sourcesOfLargeFile = (size: number) =>
  stepsOf({ "gen.sh": numbered(size, () => `. ./.env\n${USE}`) }, { ".env": namesFile(size) });

/** `size` scripts that each source one file of `size` names (49 s at 8,000 before). */
const scriptsOfLargeFile = (size: number) =>
  stepsOf(
    Object.fromEntries(
      Array.from({ length: size }, (_, index) => [`s${index}.sh`, `. ./.env\n${USE}\n`]),
    ),
    { ".env": namesFile(size) },
  );

/** A bare generator name, which PATH finds (search-path.ts). */
const BARE_USE = "openapi-typescript a.yaml -it";

/** One script whose PATH sets each add a folder before a bare generator name. */
const pathSets = (size: number) =>
  stepsOf({
    "gen.sh": numbered(size, (index) => `export PATH="$PWD/d${index}:$PATH"\n${BARE_USE}`),
  });

/** One script that sources a file adding to PATH `size` times, each before a bare name. */
const pathSources = (size: number) =>
  stepsOf(
    { "gen.sh": numbered(size, () => `. ./path.env\n${BARE_USE}`) },
    { "path.env": "PATH=./bin:$PATH\nPATH=./tools:$PATH\n" },
  );

/** One script that calls a sourced file's function `size` times, each before a use. */
const sourcedFunctionCalls = (size: number) =>
  stepsOf(
    { "gen.sh": `. ./f.env\n${numbered(size, () => `set_flags\n${USE}`)}` },
    { "f.env": `set_flags() {\n${SHARED_ENV}}\n` },
  );

/** A function `name` whose body runs the generator with the flags its callers set. */
const flagFunction = (name: string) => `${name}() {\n  ${USE}\n}\n`;

/** `size` files, by `entry`; all listed, so the plan reads them for a function's callers. */
const filesOf = (size: number, entry: (index: number) => [string, string]) =>
  Object.fromEntries(Array.from({ length: size }, (_, index) => entry(index)));

/**
 * `size` scripts that each source their own file of a function and call it: each file's
 * callers are the files that name it (sourced-function-callers.ts), found in one index.
 */
const scriptsOfOwnFunctions = (size: number) =>
  stepsOf({
    ...filesOf(size, (index) => [`s${index}.sh`, `. ./l${index}.sh\nFLAGS=-x\nf\n`]),
    ...filesOf(size, (index) => [`l${index}.sh`, flagFunction("f")]),
  });

/** One script that sources `size` files of a function each, and calls each function. */
const sourcesOfFunctionFiles = (size: number) =>
  stepsOf({
    "gen.sh": `FLAGS=-x\n${numbered(size, (index) => `. ./l${index}.sh\nf${index}`)}`,
    ...filesOf(size, (index) => [`l${index}.sh`, flagFunction(`f${index}`)]),
  });

/** One script that calls each of the `size` functions of one sourced file. */
const callsOfManyFunctions = (size: number) =>
  stepsOf({
    "gen.sh": `. ./l.sh\nFLAGS=-x\n${numbered(size, (index) => `f${index}`)}`,
    "l.sh": numbered(size, (index) => flagFunction(`f${index}`)),
  });

/** One variable that holds the bare generator name, used after each of `size` open PATH sets. */
const heldPathUses = (size: number) =>
  stepsOf({
    "gen.sh": `GEN=openapi-typescript\n${numbered(size, (index) => `export PATH="$D${index}:$PATH"\n$GEN a.yaml -it`)}`,
  });

/** `size` variables that each hold the bare generator name, each used after an open PATH. */
const heldVariables = (size: number) =>
  stepsOf({
    "gen.sh": `export PATH="$D:$PATH"\n${numbered(size, (index) => `G${index}=openapi-typescript\n$G${index} a.yaml -it`)}`,
  });

/** `size` make variables that each hold the generator name, each used after a PATH set. */
const heldMakeVariables = (size: number) =>
  stepsOf({
    Makefile: `${numbered(size, (index) => `G${index} := openapi-typescript`)}gen:\n${numbered(
      size,
      (index) => `\tPATH=./d${index}:$$PATH; $(G${index}) a.yaml -it`,
    )}`,
  });

/** A held generator name used in `size` subshells that each add to PATH (no reach cap). */
const pathSubshells = (size: number) =>
  stepsOf({
    "gen.sh": `GEN=openapi-typescript\n${numbered(size, (index) => `( PATH=./d${index}:$PATH; $GEN a.yaml -it )`)}`,
  });

/** A held generator name used after each of `size` guarded PATH sets (reach witnesses). */
const pathBranchUses = (size: number) =>
  stepsOf({
    "gen.sh": `GEN=openapi-typescript\n${numbered(size, (index) => `[ -n "$C${index}" ] && PATH=./d${index}:$PATH\n$GEN a.yaml -it`)}`,
  });

/** `size` targets that each export their own PATH (63.8 s at 8,000 before). */
const makePathTargets = (size: number) =>
  stepsOf({
    Makefile: numbered(
      size,
      (index) =>
        `t${index}: export PATH := ./d${index}:$(PATH)\nt${index}:\n\topenapi-typescript a${index}.yaml -it`,
    ),
  });

/** `size` Dockerfile stages that each set PATH before a bare generator name. */
const dockerPathStages = (size: number) =>
  stepsOf({
    Dockerfile: numbered(
      size,
      (index) => `FROM node AS s${index}\nENV PATH=/d${index}:$PATH\nRUN ${BARE_USE}`,
    ),
  });

export const SOURCE_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "subshells that each add to PATH before a held name": { base: 500, run: pathSubshells },
  "guarded PATH sets each before a held name": { base: 500, run: pathBranchUses },
  "make targets that each export their own PATH": { base: 500, run: makePathTargets },
  "Dockerfile stages that each set PATH": { base: 500, run: dockerPathStages },
  "make variables that each hold the generator name": { base: 500, run: heldMakeVariables },
  "scripts that each source their own file of a function": {
    base: 250,
    run: scriptsOfOwnFunctions,
  },
  "sources of many files of a function in one script": { base: 250, run: sourcesOfFunctionFiles },
  "calls of each function of one sourced file": { base: 250, run: callsOfManyFunctions },
  "uses of a held generator name after each PATH set": { base: 500, run: heldPathUses },
  "variables that each hold the generator name": { base: 500, run: heldVariables },
  "PATH sets each before a bare generator name": { base: 500, run: pathSets },
  "sources of a file that adds to PATH": { base: 500, run: pathSources },
  "calls of a sourced file's function": { base: 500, run: sourcedFunctionCalls },
  "sources of one large file in one script": { base: 500, run: sourcesOfLargeFile },
  "scripts that each source one large file": { base: 250, run: scriptsOfLargeFile },
  "sources of one file in one script": { base: 500, run: sourcesOfOneFile },
  "scripts that each source one file": { base: 250, run: scriptsOfOneFile },
  "a sourced file of many sets": { base: 2000, run: largeSourcedFile },
  "a chain of sourced files": { base: 250, run: sourceChain },
};
