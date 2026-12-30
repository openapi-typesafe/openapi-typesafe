import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the call graph (docs/architecture/migrate-call-graph.md): chains and
 * cycles of bodies that pass their callers' words on, in each edge kind the shell front-end
 * reads, and many generators at the end of one shared chain.
 */

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

const FORWARD = '"$@"';

/** A chain of `size` scripts that pass their words on, called once with an old flag. */
const scriptChain = (size: number) =>
  stepsOf({
    "ci.sh": "bash s0.sh -it\n",
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `s${index}.sh`,
        `bash s${index + 1}.sh ${FORWARD}\n`,
      ]),
    ),
    [`s${size}.sh`]: `npx openapi-typescript a.yaml ${FORWARD}\n`,
  });

/** A manifest with the scripts `scripts`, which runs the generator only through `gen.sh`. */
const scriptManifest = (scripts: Readonly<Record<string, string>>): string =>
  JSON.stringify({ devDependencies: { "openapi-typescript": "^7" }, scripts });

/** A chain of `size` package.json scripts that pass their appended words on to `gen.sh`. */
const manifestChain = (size: number) =>
  stepsOf({
    "ci.sh": "npm run s0 -- -it\n",
    "package.json": scriptManifest({
      ...Object.fromEntries(
        Array.from({ length: size }, (_, index) => [`s${index}`, `npm run s${index + 1} --`]),
      ),
      [`s${size}`]: "bash gen.sh",
    }),
    "gen.sh": `npx openapi-typescript a.yaml ${FORWARD}\n`,
  });

/** A cycle of `size` package.json scripts, each of which also runs `gen.sh` with its words. */
const manifestCycle = (size: number) =>
  stepsOf({
    "ci.sh": "pnpm s0 -it\n",
    "package.json": scriptManifest(
      Object.fromEntries(
        Array.from({ length: size }, (_, index) => [
          `s${index}`,
          `bash gen.sh x && pnpm s${(index + 1) % size}`,
        ]),
      ),
    ),
    "gen.sh": `npx openapi-typescript a.yaml ${FORWARD}\n`,
  });

/** A chain of `size` package.json scripts that pass an old flag on to the generator of the last. */
const generatorChain = (size: number) =>
  stepsOf({
    "package.json": scriptManifest({
      ...Object.fromEntries(
        Array.from({ length: size }, (_, index) => [`s${index}`, `pnpm s${index + 1}`]),
      ),
      [`s${size}`]: "openapi-typescript a.yaml",
      ci: "pnpm s0 -it",
    }),
  });

/** `size` generator scripts and `size` scripts that each pass every one of them an old flag. */
const generatorsThroughHub = (size: number) =>
  stepsOf({
    "package.json": scriptManifest({
      ...Object.fromEntries(
        Array.from({ length: size }, (_, index) => [`g:${index}`, "openapi-typescript a.yaml"]),
      ),
      ...Object.fromEntries(
        Array.from({ length: size }, (_, index) => [`c${index}`, 'run-s "g:* -- -it"']),
      ),
    }),
  });

/** A chain of `size` functions in the generator's own file, called from a sourcing script. */
const sameFileFunctionChain = (size: number) =>
  stepsOf({
    "lib.sh": `f0() { npx openapi-typescript a.yaml ${FORWARD}; }\n${numbered(size, (index) => `f${index + 1}() { f${index} ${FORWARD}; }\n`)}`,
    "main.sh": `. ./lib.sh\nf${size} -it\n`,
  });

/** A cycle of `size` functions in one file that pass their words to each other. */
const functionCycle = (size: number) =>
  stepsOf({
    "lib.sh": `g() { npx openapi-typescript a.yaml ${FORWARD}; }\n${numbered(size, (index) => `f${index}() { g ${FORWARD}; f${(index + 1) % size} ${FORWARD}; }\n`)}`,
    "main.sh": ". ./lib.sh\nf0 -it\n",
  });

/** A cycle of `size` functions whose forwards drop one more word each turn (`"${@:2}"`). */
const offsetCycle = (size: number) =>
  stepsOf({
    "lib.sh": `g() { npx openapi-typescript a.yaml ${FORWARD}; }\n${numbered(size, (index) => `f${index}() { g "\${@:2}"; f${(index + 1) % size} "\${@:2}"; }\n`)}`,
    "main.sh": ". ./lib.sh\nf0 x -it\n",
  });

/** `size` scripts that each pass their words on, in a chain, as a map of files. */
const forwardingScripts = (size: number, last: string) =>
  Object.fromEntries(
    Array.from({ length: size }, (_, index) => [
      `s${index}.sh`,
      index === size - 1 ? last : `bash s${index + 1}.sh ${FORWARD}\n`,
    ]),
  );

/**
 * `size` generator scripts at the end of one shared chain of `size` forwarding scripts: a walk
 * per generator reads the chain once for each of them, the one pass once for all.
 */
const sharedChain = (size: number) =>
  stepsOf({
    "ci.sh": "bash s0.sh -it\n",
    ...forwardingScripts(
      size,
      numbered(size, (index) => `bash g${index}.sh ${FORWARD}\n`),
    ),
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `g${index}.sh`,
        `npx openapi-typescript ${index}.yaml ${FORWARD}\n`,
      ]),
    ),
  });

/**
 * `size` functions, `size` names set to them and `size` calls through the names (ADR-048,
 * seventh review of stage 1): each call may run any function, which once gave `size` lists of
 * `size` calls (a V8 abort at 4000); one summary of all bodies stands for them now.
 */
const callsThroughNames = (size: number) =>
  stepsOf({
    "gen.sh": [
      numbered(size, (index) => `f${index}() { u${index}=1; }\n`),
      numbered(size, (index) => `c${index}=f${index}\n`),
      'v="$1"\n',
      numbered(size, (index) => `$c${index}\n`),
      'npx openapi-typescript a.yaml "$v"\n',
    ].join(""),
    "main.sh": "bash gen.sh -it\n",
  });

/** `size` functions whose bodies each run a program the run names: every body may run all. */
const bodiesThroughNames = (size: number) =>
  stepsOf({
    "gen.sh": [
      numbered(size, (index) => `f${index}() { u${index}=1; $c${index}; }\n`),
      numbered(size, (index) => `c${index}=f${(index + 1) % size}\n`),
      'v="$1"\nf0\nnpx openapi-typescript a.yaml "$v"\n',
    ].join(""),
    "main.sh": "bash gen.sh -it\n",
  });

/** One function whose second shell's text holds `size` words of the shell outside. */
const outsideWords = (size: number) =>
  stepsOf({
    "gen.sh": `f() { bash -c "${numbered(size, () => "npx openapi-typescript a.yaml $1; ")}"; }\nf -it\n`,
  });

/** A chain of functions that each put their word into a second shell that runs the one before. */
const secondShellChain = (size: number) =>
  stepsOf({
    "gen.sh": [
      'f0() { bash -c "npx openapi-typescript a.yaml $1"; }\n',
      numbered(size, (index) => `f${index + 1}() { eval "f${index} $1"; }\n`),
      `f${size} -it\n`,
    ].join(""),
  });

/** Many calls of many scripts through variables that name the package manager. */
const callsThroughManagerNames = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7" },
      scripts: Object.fromEntries(
        Array.from({ length: size }, (_, index) => [`s${index}`, "openapi-typescript a.yaml"]),
      ),
    }),
    "ci.sh": numbered(size, (index) => `P${index}=pnpm\n$P${index} s${index} -it\n`),
  });

/** `size` packages of a workspace, and `size` calls that each name one of them. */
const callsOfNamedPackages = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `packages/p${index}/package.json`,
        JSON.stringify({
          name: `p${index}`,
          devDependencies: { "openapi-typescript": "^7" },
          scripts: { gen: "openapi-typescript a.yaml" },
        }),
      ]),
    ),
    "ci.sh": numbered(size, (index) => `pnpm --filter p${index} gen -it\n`),
  });

/** `size` calls that a second shell gives a function which runs its words. */
const callsThroughRunner = (size: number) =>
  stepsOf({
    "package.json": scriptManifest({ gen: "openapi-typescript a.yaml" }),
    "ci.sh": `run() { "$@"; }\n${numbered(size, () => "bash -c 'retry npm run gen -- -it'\nrun pnpm gen -it\n")}`,
  });

/** `size` sets of a name and `size` calls that read it after a command that may set any name. */
const heldBehindRunner = (size: number) =>
  stepsOf({
    "package.json": scriptManifest({ gen: "openapi-typescript a.yaml" }),
    "ci.sh": `run() { "$@"; }\n${numbered(size, (index) => `F=x${index}.ts\nrun pnpm gen -o "$F"\n`)}`,
  });

export const CALL_GRAPH_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "many calls through names beside many functions": { base: 250, run: callsThroughNames },
  "many function bodies that call through names": { base: 250, run: bodiesThroughNames },
  "generators at the end of one shared chain of forwards": { base: 50, run: sharedChain },
  "a chain of scripts that pass their words on": { base: 125, run: scriptChain },
  "a chain of package.json scripts that pass their words on": { base: 125, run: manifestChain },
  "a cycle of package.json scripts that run a script": { base: 125, run: manifestCycle },
  "a chain of package.json scripts that pass words to a generator": {
    base: 125,
    run: generatorChain,
  },
  "scripts that run every generator script of a pattern": { base: 50, run: generatorsThroughHub },
  "a chain of functions in the generator's own file": { base: 125, run: sameFileFunctionChain },
  "a cycle of functions that pass their words on": { base: 125, run: functionCycle },
  "a cycle of functions that drop a word each turn": { base: 125, run: offsetCycle },
  "a second shell with many words of the shell outside": { base: 100, run: outsideWords },
  "a chain of functions through second shells": { base: 100, run: secondShellChain },
  "calls that each name one package of a workspace": { base: 100, run: callsOfNamedPackages },
  "many commands among the words of others": { base: 100, run: callsThroughRunner },
  "many calls through names of the package manager": { base: 100, run: callsThroughManagerNames },
  "many held values behind a command that runs its words": { base: 100, run: heldBehindRunner },
};
