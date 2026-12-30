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

/** The files of `size` folders. */
const inFolders = (size: number, file: (index: number) => readonly [string, string]) =>
  Object.fromEntries(Array.from({ length: size }, (_, index) => file(index)));

/** Many justfiles with one recipe name, and many calls whose folder the tool does not see. */
const callsOfUnseenFolders = (size: number): Promise<number> =>
  stepsOf({
    ...inFolders(size, (index) => [`d${index}/justfile`, `gen *f:\n${GENERATOR}`]),
    "ci.sh": `cd "$D"\n${lines(size, () => "just gen -it\n")}`,
  });

/** The same with a variable that each call sets. */
const settingsOfUnseenFolders = (size: number): Promise<number> =>
  stepsOf({
    ...inFolders(size, (index) => [
      `d${index}/justfile`,
      `v := ""\ngen:\n    npx openapi-typescript a.yaml {{v}}\n`,
    ]),
    "ci.sh": `cd "$D"\n${lines(size, () => "just v=-it gen\n")}`,
  });

/** Many calls of a computed name in folders the tool does not see. */
const computedNamesOfUnseenFolders = (size: number): Promise<number> =>
  stepsOf({
    ...inFolders(size, (index) => [`d${index}/justfile`, `gen *f:\n${GENERATOR}`]),
    "ci.sh": `cd "$D"\n${lines(size, () => 'just "$R" -it\n')}`,
  });

/** Many justfiles that import one file and are each called by their path. */
const sharedImport = (size: number): Promise<number> =>
  stepsOf({
    "common.just": "flags := '-it'\nlint:\n    echo\n",
    ...inFolders(size, (index) => [
      `d${index}/justfile`,
      `import '../common.just'\ngen *f:\n${GENERATOR}`,
    ]),
    "ci.sh": lines(size, (index) => `just -f d${index}/justfile gen -it\n`),
  });

/** One justfile that imports many files, each with a recipe and a variable it reads. */
const manyImports = (size: number): Promise<number> =>
  stepsOf({
    justfile: lines(size, (index) => `import 'd${index}.just'\n`),
    ...inFolders(size, (index) => [
      `d${index}.just`,
      `v${index} := '-it'\nr${index} *f:\n    npx openapi-typescript a.yaml {{f}} {{v${index}}}\n`,
    ]),
    "ci.sh": lines(size, (index) => `just r${index} -it\n`),
  });

/** One justfile with many modules, each called by its path. */
const manyModules = (size: number): Promise<number> =>
  stepsOf({
    justfile: lines(size, (index) => `mod m${index}\n`),
    ...inFolders(size, (index) => [`m${index}.just`, `gen *f:\n${GENERATOR}`]),
    "ci.sh": lines(size, (index) => `just m${index} gen -it\n`),
  });

/** Many headers that go on in the next line and that nothing closes. */
const openHeaders = (size: number): Promise<number> =>
  stepsOf({
    justfile: `gen *f:\n${GENERATOR}${lines(size, (index) => `r${index} f='-it': (gen \\\n    f\n`)}`,
    "ci.sh": lines(size, (index) => `just r${index}\n`),
  });

/** One header with many lines in its parentheses, and one with many marks. */
const longHeader = (size: number): Promise<number> =>
  stepsOf({
    justfile: `gen *f:\n${GENERATOR}a: (gen\n${"    '-it'\n".repeat(size)}  )\nb: ${"\\\n    a ".repeat(size)}\n`,
    "ci.sh": "just b\n",
  });

export const JUST_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a chain of just recipes that pass a parameter on": { base: 250, run: dependencyChain },
  "a chain of just recipes that each run the one before twice": { base: 250, run: justDiamond },
  "a chain of just variables, the first set by a call": { base: 250, run: variableChain },
  "many just calls of one recipe": { base: 250, run: manyCalls },
  "one just call of many recipes": { base: 250, run: manyRecipesInOneCall },
  "many just recipes that each run a script": { base: 100, run: manyScripts },
  "many just calls of a computed recipe name": { base: 100, run: computedNames },
  "many just calls in unseen folders of many justfiles": { base: 100, run: callsOfUnseenFolders },
  "many just settings in unseen folders": { base: 100, run: settingsOfUnseenFolders },
  "many computed just names in unseen folders": { base: 100, run: computedNamesOfUnseenFolders },
  "many justfiles that import one file": { base: 100, run: sharedImport },
  "one justfile that imports many files": { base: 100, run: manyImports },
  "one justfile with many modules": { base: 100, run: manyModules },
  "many just headers that nothing closes": { base: 250, run: openHeaders },
  "one just header over many lines": { base: 250, run: longHeader },
};
