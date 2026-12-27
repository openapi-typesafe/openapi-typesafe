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

export const CALL_GRAPH_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "generators at the end of one shared chain of forwards": { base: 50, run: sharedChain },
  "a chain of scripts that pass their words on": { base: 125, run: scriptChain },
  "a chain of functions in the generator's own file": { base: 125, run: sameFileFunctionChain },
  "a cycle of functions that pass their words on": { base: 125, run: functionCycle },
  "a cycle of functions that drop a word each turn": { base: 125, run: offsetCycle },
};
