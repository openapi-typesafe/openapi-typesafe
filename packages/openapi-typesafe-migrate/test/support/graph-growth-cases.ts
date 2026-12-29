import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Growth cases of the graphs the tool walks (review of the simplification, round 15): the calls
 * between shell functions, the rings of sourced files and the prerequisites of make rules. Each
 * once grew faster than its size: callers were found per path (exponential for a diamond of
 * calls), by recursion (a stack overflow at 3000 functions), or by a search of all calls per
 * function; each sourced file's summary was compared as JSON per pass of the worklist; and the
 * dependents of each target were found by a search of all rules.
 */

/** `size` lines, each made by `line` from its index. */
const lines = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

const GENERATOR = 'f0() { npx openapi-typescript a.yaml "$@"; }\n';

/** A chain of functions, each calling the one before with its words, run with an old flag. */
const functionChain = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `${GENERATOR}${lines(size, (index) => `f${index + 1}() { f${index} "$@"; }\n`)}f${size} -it\n`,
  });

/** A chain of functions, each calling the one before twice: 2^size paths to the generator. */
const functionDiamond = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `${GENERATOR}${lines(
      size,
      (index) => `f${index + 1}() { f${index} "$@"; f${index} "$@"; }\n`,
    )}f${size} -it\n`,
  });

/** Many functions that call one generator function, each called once. */
const functionFan = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `${GENERATOR}${lines(size, (index) => `g${index}() { f0 "$@" --x${index}; }\ng${index} -it\n`)}`,
  });

/** A ring of sourced files, each sourcing the next once, guarded by `guard`. */
const sourcedRing =
  (guard: (index: number, next: number) => string) =>
  (size: number): Promise<number> =>
    stepsOf({
      "gen.sh": ". ./s0.sh\nnpx openapi-typescript a.yaml $F0 -it\n",
      ...Object.fromEntries(
        Array.from({ length: size }, (_, index) => [
          `s${index}.sh`,
          guard(index, (index + 1) % size),
        ]),
      ),
    });

/** A chain of rules, each a prerequisite of the next, whose recipes run one value. */
const prerequisiteChain = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `Q = $(P) a.yaml -it\nP = cd . && npx openapi-typescript\n${lines(
      size,
      (index) => `t${index}:${index > 0 ? ` t${index - 1}` : ""}\n\t$(Q)\n`,
    )}`,
  });

/** Round 16: a chain of forwarders written before the generator they reach. */
const forwardChain = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `${lines(size, (index) => `f${index}() { f${index + 1} "$@"; }\n`)}f${size}() { npx openapi-typescript a.yaml "$@"; }\nf0 -it\n`,
  });

/** Round 16: a chain of functions, each also calling a later one, a ring of calls back. */
const backRing = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `${GENERATOR}${lines(
      size,
      (index) => `f${index + 1}() { f${index} "$@"; f${(index + 2) % (size + 1)} "$@"; }\n`,
    )}f${size} -it\n`,
  });

const RECIPE_VALUES = "Q = $(P) a.yaml -it\nP = cd . && npx openapi-typescript\n";

/** Round 16: prerequisites written as references, and one target-specific value elsewhere. */
const referencedPrerequisites = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `${RECIPE_VALUES}D = x\nz: P = npx other\n${lines(
      size,
      (index) => `t${index}: $(D)${index % 3} t${index > 0 ? index - 1 : 0}x\n\t$(Q)\n`,
    )}`,
  });

/** Round 16: a chain of targets, each with a target-specific value of its own. */
const targetValueChain = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `Q = $(P) a.yaml -it\nP = npx other\n${lines(
      size,
      (index) =>
        `t${index}: P = cd . && npx openapi-typescript\nt${index}:${index > 0 ? ` t${index - 1}` : ""}\n\t$(Q)\n`,
    )}`,
  });

/** Round 16: a ring of sourced files, each under an if, over many layers of names. */
const layeredRing = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `${lines(size, (index) => `V${index}=\n`)}FLAGS=--alphabetize\n. ./s0.sh\nnpx openapi-typescript a.yaml $FLAGS -it\n`,
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `s${index}.sh`,
        `if [ -z "$V${index}" ]; then\n  V${index}=1\n  F${index}=x\n  . ./s${(index + 1) % size}.sh\nfi\n`,
      ]),
    ),
  });

/** Round 16: many choices in one value run by a recipe, each read on its own paths. */
const manyChoices = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `F = ${lines(size, (index) => `-$(if $(X${index}),it,-a${index}) `)}\ngen:\n\tnpx openapi-typescript a.yaml $(F)\n`,
  });

/** Round 16: calls nested in a recipe word, each read by the shell as a reference. */
const recipeNest = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `gen:\n\tnpx openapi-typescript a.yaml ${"$(if $(X),".repeat(size)}-it${",)".repeat(size)}\n`,
  });

/** Round 17: one variable set again and again to the name of a function, then run. */
const variableReassigned = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `f() { npx openapi-typescript a.yaml "$@"; }\n${lines(size, (index) => `c=f\n$c -it --x${index}\n`)}`,
  });

/**
 * Review of the call graph: many copies of the first parameter, each after a `shift`, each
 * read by the generator. Each copy once walked every `shift` before it (N²).
 */
const shiftedCopies = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `g() {\n${lines(size, (index) => `  v${index}="$1"; shift\n  npx openapi-typescript a.yaml "$v${index}"\n`)}}\ng ${"a ".repeat(size)}-it\n`,
  });

/**
 * Stage 2: a chain of functions that each shift other counts of words. A state is kept for each
 * list of counts, which the calls of a chain would else join into new ones.
 */
const shiftingChain = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `f0() { shift 2; npx openapi-typescript a.yaml "$@"; }\n${lines(
      size,
      (index) =>
        `f${index + 1}() { shift ${(index % 4) + 1}; f${index} "$@"; f${index} x y "$@"; }\n`,
    )}f${size} a b -it\n`,
  });

/** Stage 2: many functions that each `shift` after a source of a file the tool reads. */
const shiftsAfterSource = (size: number): Promise<number> =>
  stepsOf({
    "lib.sh": 'g() { npx openapi-typescript a.yaml "$@"; }\n',
    "gen.sh": `. ./lib.sh\n${lines(size, (index) => `f${index}() { shift 2; g "$@"; }\nf${index} x -it\n`)}`,
  });

/** Round 17: many scripts of one manifest that each pass an old flag to the generator script. */
const scriptCallers = (size: number): Promise<number> =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7" },
      scripts: {
        gen: "npx openapi-typescript a.yaml",
        ...Object.fromEntries(
          Array.from({ length: size }, (_, index) => [`c${index}`, "npm run gen -- -it"]),
        ),
      },
    }),
  });

/**
 * Round 18: a root script that runs the generator script of each of many workspace packages
 * with an old flag. The walk of the passed-on calls once rebuilt its visited set per call.
 */
const manyPackages = (size: number): Promise<number> =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7" },
      workspaces: ["p/*"],
      scripts: { ci: `${lines(size, (index) => `npm run gen -w p/p${index} -- -it && `)}true` },
    }),
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `p/p${index}/package.json`,
        JSON.stringify({ name: `p${index}`, scripts: { gen: "npx openapi-typescript a.yaml" } }),
      ]),
    ),
  });

/**
 * Many scripts of one manifest, each running a shell script of its own that passes its words to
 * the generator: the scripts were walked once for each shell script.
 */
const scriptPerFile = (size: number): Promise<number> =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7" },
      scripts: Object.fromEntries(
        Array.from({ length: size }, (_, index) => [`g${index}`, `bash s${index}.sh x`]),
      ),
    }),
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `s${index}.sh`,
        'npx openapi-typescript a.yaml "$1"\n',
      ]),
    ),
  });

/**
 * Round 18: many pattern rules, each a prerequisite pattern of its own: the targets that need
 * each were once matched against every prerequisite of the file.
 */
const patternChain = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `Q = $(P) a.yaml -it\nP = npx other\n${lines(
      size,
      (index) =>
        `t${index}: P = cd . && npx openapi-typescript\nt${index}: x_${index}.o\n` +
        `%_${index}.o: %_${index}.c\n\t$(Q)\n`,
    )}`,
  });

/**
 * Round 20: many pattern rules and targets with an escaped `%` (`x\%0.o`), which GNU make matches
 * by their written and their unquoted names: each was once matched against every assignment.
 */
const escapedPatterns = (size: number): Promise<number> =>
  stepsOf({
    Makefile: `Q = $(P) a.yaml -it\nP = npx other\n${lines(
      size,
      (index) =>
        `t${index}: P = cd . && npx openapi-typescript\nt${index}: x\\%${index}.o\n` +
        `%\\%${index}.o:\n\t$(Q)\nx\\%${index}.c: P = npx other\n`,
    )}`,
  });

export const GRAPH_GROWTH_CASES: Record<string, GrowthCase> = {
  "many escaped percent targets and patterns": { base: 100, run: escapedPatterns },
  "a root script that runs the generator script of many packages": {
    base: 200,
    run: manyPackages,
  },
  "many package.json scripts that each run a shell script": { base: 100, run: scriptPerFile },
  "many pattern rules, each with a pattern prerequisite": { base: 100, run: patternChain },
  "one variable set to a function name again and again": { base: 500, run: variableReassigned },
  "many scripts that pass an old flag to the generator script": {
    base: 500,
    run: scriptCallers,
  },
  "a chain of forwarders written before the generator": { base: 1000, run: forwardChain },
  "a chain of shell functions with calls back": { base: 500, run: backRing },
  "prerequisites written as references, with a target-specific value": {
    base: 500,
    run: referencedPrerequisites,
  },
  "a chain of targets, each with a target-specific value": { base: 500, run: targetValueChain },
  "a ring of sourced files under an if, over many names": { base: 250, run: layeredRing },
  "many glued choices in a value run by a recipe": { base: 500, run: manyChoices },
  "make calls nested in a recipe word": { base: 500, run: recipeNest },
  "a chain of shell functions that pass their words on": { base: 1000, run: functionChain },
  "a chain of shell functions that each call the one before twice": {
    base: 1000,
    run: functionDiamond,
  },
  "many shell functions that call one generator function": { base: 500, run: functionFan },
  "a ring of sourced files under an if": {
    base: 250,
    run: sourcedRing(
      (index, next) => `F${index}=--a\n[ -n "$V${index}" ] || { V${index}=1; . ./s${next}.sh; }\n`,
    ),
  },
  "a ring of sourced files that return early": {
    base: 250,
    run: sourcedRing(
      (index, next) =>
        `[ -n "$V${index}" ] && return\nV${index}=1\nF${index}=--a\n. ./s${next}.sh\n`,
    ),
  },
  "many copies of a parameter, each after a shift": { base: 500, run: shiftedCopies },
  "a chain of functions that each shift more words": { base: 250, run: shiftingChain },
  "many functions that shift after a source": { base: 250, run: shiftsAfterSource },
  "a chain of make rules, each a prerequisite of the next": {
    base: 500,
    run: prerequisiteChain,
  },
};
