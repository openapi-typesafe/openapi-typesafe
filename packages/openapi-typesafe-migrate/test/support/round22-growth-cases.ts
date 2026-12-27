import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the twenty-second review: the new readers of substitution outputs, piped
 * text commands, structured unread files, files that a shell runs, recipes that share a
 * parameter name, and placeholder command lines. The deep chain of sourced files with a function
 * each, which the round 21 rewrite of function-tables.ts made square again (142 s at 8,000
 * files), is guarded at 8,000 files by its count of table reads (function-tables.test.ts): the
 * coverage counter of work-growth.test.ts cannot hold a run of that size.
 */

const DEPENDENCIES = { "openapi-typescript": "^7" };

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

const files = (size: number, path: (index: number) => string, text: (index: number) => string) =>
  Object.fromEntries(Array.from({ length: size }, (_, index) => [path(index), text(index)]));

/** `size` Makefile values from `$(shell printf …)`, then a generator recipe. */
const shellPrintfValues = (size: number) =>
  stepsOf({
    Makefile: `${numbered(size, (index) => `C${index} := $(shell printf '%s' 'x${index}')\n`)}gen:\n\t$(C0) npx openapi-typescript a.yaml -it\n`,
  });

/** `size` text commands, each piped to another, then the generator. */
const pipedTextCommands = (size: number) =>
  stepsOf({
    "gen.sh": `${numbered(
      size,
      (index) => `echo "step ${index} openapi-typescript" 2>&1 | grep -q x${index} || true\n`,
    )}npx openapi-typescript a.yaml -it\n`,
  });

/** `size` structured unread files, each with many bare names and one command. */
const structuredFiles = (size: number) =>
  stepsOf(
    files(
      size,
      (index) => `d${index}/conf.json`,
      (index) =>
        JSON.stringify({
          tools: numbered(20, (k) => `"openapi-typescript-${k}" openapi-typescript,`),
          run: index % 2 === 0 ? "npx openapi-typescript a.yaml" : "openapi-typescript",
        }),
    ),
  );

/** One script that runs `size` text files with a shell, each running the generator. */
const shellRunFiles = (size: number) =>
  stepsOf({
    "gen.sh": numbered(size, (index) => `bash ci/c${index}.txt\ncat d${index}.md | sh\n`),
    ...files(
      size,
      (index) => `ci/c${index}.txt`,
      () => "npx openapi-typescript a.yaml -it\n",
    ),
    ...files(
      size,
      (index) => `d${index}.md`,
      () => "npx openapi-typescript b.yaml\n",
    ),
  });

/** A justfile of `size` recipes that share one parameter name. */
const sharedParameters = (size: number) =>
  stepsOf({
    justfile: numbered(
      size,
      (index) =>
        `r${index} flags="${index % 2 === 0 ? "-it" : "--x"}":\n    npx openapi-typescript a${index}.yaml {{flags}}\n`,
    ),
  });

/** `size` concurrently command lines with a placeholder each. */
const placeholderLines = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: DEPENDENCIES,
      scripts: {
        gen: `concurrently -P ${numbered(size, (index) => `"npx openapi-typescript a${index}.yaml {${(index % 9) + 1}}" `)}-- -it`,
      },
    }),
  });

/** A Makefile of `size` rules, each with recipe lines that read the target variable. */
const targetVariableRecipes = (size: number) =>
  stepsOf({
    Makefile: numbered(
      size,
      (index) => `t${index} openapi-typescript:\n\t# step\n\tcp a $@\n\ttouch $(@)\n`,
    ),
  });

export const ROUND22_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "Makefile rules whose recipes read the target variable": {
    base: 500,
    run: targetVariableRecipes,
  },
  "Makefile values from $(shell printf)": { base: 500, run: shellPrintfValues },
  "text commands piped to others": { base: 500, run: pipedTextCommands },
  "structured unread files of bare names": { base: 250, run: structuredFiles },
  "text files that a shell runs": { base: 125, run: shellRunFiles },
  "recipes that share a parameter name": { base: 250, run: sharedParameters },
  "concurrently command lines with placeholders": { base: 250, run: placeholderLines },
};
