import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the twenty-third review: many files that a shell runs (planProject built
 * the set of whole-run files once per file, square in the files: 33 s at 16,000), justfile
 * defaults that are expressions, glued placeholders, array commands in data files, Makefile
 * automatic variables and `!=` values, and `$GITHUB_OUTPUT` writes.
 */

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

const files = (size: number, path: (index: number) => string, text: (index: number) => string) =>
  Object.fromEntries(Array.from({ length: size }, (_, index) => [path(index), text(index)]));

/** One script that runs `size` text files with a shell, and pipes `size` others to one. */
const shellRunFiles = (size: number) =>
  stepsOf({
    "gen.sh": numbered(size, (index) => `bash ci/c${index}.txt\ncat ci/d${index}.txt | sh\n`),
    ...files(
      size,
      (index) => `ci/c${index}.txt`,
      () => "npx openapi-typescript a.yaml -it\n",
    ),
    ...files(
      size,
      (index) => `ci/d${index}.txt`,
      () => "echo x\n",
    ),
  });

/** A justfile of `size` recipes whose defaults chain earlier parameters and values. */
const justDefaultExpressions = (size: number) =>
  stepsOf({
    justfile: `f := "--imm" + "utable"\n${numbered(
      size,
      (index) => `r${index} a=f b=(a + "") c=b:\n    npx openapi-typescript a${index}.yaml {{c}}\n`,
    )}`,
  });

/** `size` concurrently command lines with a glued placeholder each. */
const gluedPlaceholders = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7" },
      scripts: {
        gen: `concurrently -P ${numbered(size, (index) => `"npx openapi-typescript a${index}.yaml -{${(index % 9) + 1}}" `)}-- it`,
      },
    }),
  });

/** `size` data files, each with a command array split across lines and many bare names. */
const arrayCommands = (size: number) =>
  stepsOf(
    files(
      size,
      (index) => `d${index}/run.json`,
      () =>
        JSON.stringify(
          {
            cmd: ["npx", "openapi-typescript", "a.yaml"],
            list: Array.from({ length: 30 }, (_, k) => `openapi-typescript-${k}`),
          },
          null,
          2,
        ),
    ),
  );

/** A Makefile of `size` pattern rules and `!=` values that read automatic variables. */
const makeAutomaticVariables = (size: number) =>
  stepsOf({
    Makefile: numbered(
      size,
      (index) =>
        `V${index} != printf x${index}\nrun${index}-%: x${index}.yaml\n\tnpx $* $< $(V${index})\n`,
    ),
  });

/** A workflow of `size` steps, each writing an output that the next step runs. */
const githubOutputs = (size: number) =>
  stepsOf({
    ".github/workflows/a.yml": `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${numbered(
      size,
      (index) =>
        `      - id: s${index}\n        run: echo "c=npx openapi-typescript a${index}.yaml" >> "$GITHUB_OUTPUT"\n      - run: \${{ steps.s${index}.outputs.c }}\n`,
    )}`,
  });

export const ROUND23_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "many text files that a shell runs": { base: 500, run: shellRunFiles },
  "justfile defaults that chain expressions": { base: 250, run: justDefaultExpressions },
  "concurrently command lines with glued placeholders": { base: 250, run: gluedPlaceholders },
  "data files with array commands": { base: 250, run: arrayCommands },
  "Makefile pattern rules with automatic variables": { base: 250, run: makeAutomaticVariables },
  "workflow steps that run outputs": { base: 125, run: githubOutputs },
};
