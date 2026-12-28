import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Growth cases of just recipes in the call graph: chains of recipes and of variables, and many
 * calls of one justfile, whose names, parameters and imports are read once for the project.
 */

const GENERATOR = "    npx openapi-typescript a.yaml {{f}}\n";

const lines = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

/** A chain of recipes, each a dependency that passes its parameter to the one before. */
const dependencyChain = (size: number): Promise<number> =>
  stepsOf({
    justfile: `r0 *f:\n${GENERATOR}${lines(size, (index) => `r${index + 1} *f: (r${index} f)\n`)}`,
    "ci.sh": `just r${size} -it\n`,
  });

/** A chain of recipes, each running just for the one before twice: 2^size paths. */
const justDiamond = (size: number): Promise<number> =>
  stepsOf({
    justfile: `r0 *f:\n${GENERATOR}${lines(
      size,
      (index) => `r${index + 1} *f:\n    just r${index} {{f}}\n    just r${index} {{f}}\n`,
    )}`,
    "ci.sh": `just r${size} -it\n`,
  });

/** A chain of variables, each reading the one before, the first set by a call. */
const variableChain = (size: number): Promise<number> =>
  stepsOf({
    justfile: `v0 := ""\n${lines(size, (index) => `v${index + 1} := v${index}\n`)}gen f=v${size}:\n${GENERATOR}`,
    "ci.sh": "just v0=-it gen\n",
  });

/** Many commands that call one recipe, each setting a variable. */
const manyCalls = (size: number): Promise<number> =>
  stepsOf({
    justfile: `v := ""\ngen *f:\n${GENERATOR}`,
    "ci.sh": lines(size, (index) => `just v=x${index} gen -it\n`),
  });

/** One command line that names many recipes. */
const manyRecipesInOneCall = (size: number): Promise<number> =>
  stepsOf({
    justfile: lines(size, (index) => `r${index} f:\n${GENERATOR}`),
    "ci.sh": `just ${lines(size, (index) => `r${index} -it `)}\n`,
  });

/** Many recipes that each run a script of their own with their parameter. */
const manyScripts = (size: number): Promise<number> =>
  stepsOf({
    justfile: lines(size, (index) => `r${index} *f:\n    bash g${index}.sh {{f}}\n`),
    "ci.sh": lines(size, (index) => `just r${index} -it\n`),
    ...Object.fromEntries(
      Array.from({ length: size }, (_, index) => [
        `g${index}.sh`,
        'npx openapi-typescript a.yaml "$@"\n',
      ]),
    ),
  });

/** Many calls of a recipe whose name the shell computes, which may run any of many recipes. */
const computedNames = (size: number): Promise<number> =>
  stepsOf({
    justfile: lines(size, (index) => `r${index} *f:\n${GENERATOR}`),
    "ci.sh": lines(size, () => 'just "$R" -it\n'),
  });

export const JUST_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a chain of just recipes that pass a parameter on": { base: 250, run: dependencyChain },
  "a chain of just recipes that each run the one before twice": { base: 250, run: justDiamond },
  "a chain of just variables, the first set by a call": { base: 250, run: variableChain },
  "many just calls of one recipe": { base: 250, run: manyCalls },
  "one just call of many recipes": { base: 250, run: manyRecipesInOneCall },
  "many just recipes that each run a script": { base: 100, run: manyScripts },
  "many just calls of a computed recipe name": { base: 100, run: computedNames },
};
