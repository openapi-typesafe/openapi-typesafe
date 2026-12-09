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

export const GRAPH_GROWTH_CASES: Record<string, GrowthCase> = {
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
  "a chain of make rules, each a prerequisite of the next": {
    base: 500,
    run: prerequisiteChain,
  },
};
