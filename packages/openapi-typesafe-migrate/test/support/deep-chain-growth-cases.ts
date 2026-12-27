import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Growth cases of the walks along chains (ADR-048, the stack fix after round 19): each walk was
 * recursive and overflowed the call stack at a few thousand links, or walked the chain once per
 * link. Each case runs at 2000, 4000 and 8000 links: the walks keep their links on an explicit
 * stack and read each link once.
 */

/** The base size: the counts are read at 2000, 4000 and 8000 links. */
const BASE = 2000;
/** The base size of the Makefile cases (below). */
const MAKE_BASE = 500;
/** The links of a chain that every case runs with, on the default call stack. */
export const DEEP_CHAIN_LINKS = 8000;

/** `size` lines, each made by `line` from its index. */
const lines = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

/** A variable read in the last of a chain of shell functions (variable-reach.ts). */
const variableChain = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `X=-it\n${lines(size, (index) => `f${index}() { f${index + 1}; }\n`)}f${size}() { npx openapi-typescript a.yaml $X; }\nf0\n`,
  });

/** A chain of functions in a sourced file, the last one setting the flags (sourced-functions.ts). */
const sourcedFunctionChain = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": ". ./lib.sh\nf0\nnpx openapi-typescript a.yaml $F\n",
    "lib.sh": `${lines(size, (index) => `f${index}() { f${index + 1}; }\n`)}f${size}() { F=-it; }\n`,
  });

/** A GitLab CI job at the end of an extends chain whose last job says `key` (gitlab-*.ts). */
const gitlabChain =
  (key: string) =>
  (size: number): Promise<number> =>
    stepsOf({
      ".gitlab-ci.yml": `variables:\n  F: -it\n${lines(size, (index) => `.j${index}:\n  extends: .j${index + 1}\n`)}.j${size}:\n${key}job:\n  extends: .j0\n  script:\n    - npx openapi-typescript a.yaml $F\n`,
    });

/** A Compose service at the end of an extends chain whose last service runs the generator. */
const composeChain = (size: number): Promise<number> =>
  stepsOf({
    "compose.yaml": `services:\n${lines(size, (index) => `  s${index}:\n    extends: s${index + 1}\n`)}  s${size}:\n    image: node\n    entrypoint: ["npx", "openapi-typescript"]\n    command: ["a.yaml", "-it"]\n`,
  });

/** An include line named by a chain of references, `=` or `:=` (make-value-texts.ts). */
const includeChain =
  (operator: string) =>
  (size: number): Promise<number> => {
    const chain =
      operator === "="
        ? `${lines(size, (index) => `V${index} = $(V${index + 1})\n`)}V${size} = m.mk\n`
        : `V${size} := m.mk\n${lines(size, (index) => `V${size - 1 - index} := $(V${size - index})\n`)}`;
    return stepsOf({
      Makefile: `${chain}include $(V0)\ngen:\n\tnpx openapi-typescript a.yaml $(F)\n`,
      "m.mk": "F = -it\n",
    });
  };

/** Subshells nested in one another around the generator (function-effects.ts `nearestScope`). */
const nestedSubshells = (size: number): Promise<number> =>
  stepsOf({
    "gen.sh": `${"(".repeat(size)}npx openapi-typescript a.yaml -it${")".repeat(size)}\n`,
  });

export const DEEP_CHAIN_GROWTH_CASES: Record<string, GrowthCase> = {
  "a variable read at the end of a chain of shell functions": { base: BASE, run: variableChain },
  "a chain of functions in a sourced file": { base: BASE, run: sourcedFunctionChain },
  "a GitLab CI extends chain to a before_script": {
    base: BASE,
    run: gitlabChain("  inherit:\n    variables: false\n  before_script:\n    - export G=1\n"),
  },
  "a GitLab CI extends chain to an inherit default": {
    base: BASE,
    run: gitlabChain("  inherit:\n    default: false\n"),
  },
  "a Compose extends chain": { base: BASE, run: composeChain },
  // A Makefile line costs about 8000 counted blocks, so the counts of these two stop at 2000
  // links; deep-chains.test.ts runs every case at 8000 links.
  "an include named by a chain of recursive references": {
    base: MAKE_BASE,
    run: includeChain("="),
  },
  "an include named by a chain of simple assignments": {
    base: MAKE_BASE,
    run: includeChain(":="),
  },
  "subshells nested in one another": { base: BASE, run: nestedSubshells },
};
