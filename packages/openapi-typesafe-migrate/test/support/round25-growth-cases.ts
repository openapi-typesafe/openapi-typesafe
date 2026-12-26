import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the twenty-fifth review: Makefile variables that rule headers and
 * evaluated templates name through chains of other variables, environment-file writes the tool
 * cannot read, find expressions with many operators, TOML arrays of every string form, anchored
 * YAML lists used by many aliases, and a function redefined many times.
 */

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

/** A Makefile of `size` chained variables, the last named by a header and an evaluated rule. */
const makeHeaderChain = (size: number) =>
  stepsOf({
    Makefile: `N0 = openapi-typescript\n${numbered(size, (index) => `N${index + 1} = $(N${index}:%=%)\n`)}gen: $(N${size})\n\tnpx $< a.yaml -it\n$(eval t: $(N${size}))\n`,
  });

/** A Makefile whose kept header value freezes `size` rules through one shared program. */
const makeFrozenRules = (size: number) =>
  stepsOf({
    Makefile: `N = openapi-typescript\nGEN = npx openapi-typescript\ngen: $(N)\n\t$(GEN) $< -it\nopenapi-typescript:\n\t@true\n${numbered(size, (index) => `b${index}:\n\t$(GEN) b${index}.yaml $(F${index}) -it\nF${index} = --output x${index}.ts\n`)}`,
  });

/** A Makefile of `size` templates that eval calls, each with a recipe and a header. */
const makeTemplates = (size: number) =>
  stepsOf({
    Makefile: numbered(
      size,
      (index) =>
        `define T${index}\nt${index}: $$(D${index})\n\tnpx openapi-typescript a${index}.yaml -it\nendef\n$(eval $(call T${index},x))\n`,
    ),
  });

/** A workflow of `size` steps whose writes the tool cannot read (`echo -e`, printf, cat). */
const unreadEnvWrites = (size: number) =>
  stepsOf({
    ".github/workflows/a.yml": `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${numbered(
      size,
      (index) =>
        `      - run: |\n          echo -e "C${index}=npx openapi-typescript a.yaml" >> "$GITHUB_ENV"\n          printf '%s=%s\\n' D${index} "x" >> "$GITHUB_ENV"\n          cat >> "$GITHUB_ENV" <<EOF\n          E${index}<<X\n          npx openapi-typescript b.yaml\n          X\n          EOF\n`,
    )}`,
  });

/** One script of `size` finds whose expressions mix `-o`, `!` and groups. */
const findExpressions = (size: number) =>
  stepsOf({
    "gen.sh": numbered(
      size,
      (index) =>
        `find ci \\( -name a${index}.txt -o ! -name b${index}.txt \\) -a -type f -exec bash {} \\;\n`,
    ),
    "ci/cmds.txt": "npx openapi-typescript a.yaml -it\n",
  });

/** A TOML file of `size` arrays, each in another string form, with escapes. */
const tomlForms = (size: number) =>
  stepsOf({
    "fly.toml": `[processes]\n${numbered(
      size,
      (index) => `p${index} = ["""npx""", '''x''', "a\\u0065${index}", 'b', """c\\\n  d"""] # c\n`,
    )}gen = ["npx", "openapi-typ\\u0065script", "a.yaml"]\n`,
  });

/** A YAML data file of one anchored command list and `size` aliases of it. */
const anchoredLists = (size: number) =>
  stepsOf({
    "deploy/app.yaml": `base: &cmd [npx, openapi-typescript, a.yaml, -it]\n${numbered(size, (index) => `j${index}:\n  run: *cmd\n`)}`,
  });

/** A script that defines one function `size` times and calls it after each definition. */
const redefinedFunction = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7" },
      scripts: { gen: "bash ci/run.sh" },
    }),
    "ci/run.sh": `gen() { npx openapi-typescript a.yaml "$@"; }\n${numbered(size, (index) => `gen() { npx openapi-typescript ${index}.yaml "$@"; }\ngen -it\n`)}`,
  });

/**
 * A script of `size` guarded and background definitions of one function, each before a call:
 * none replaces the body (round 26), so every call reaches the generator.
 */
const guardedRedefinitions = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7" },
      scripts: { gen: "bash ci/run.sh" },
    }),
    "ci/run.sh": `gen() { npx openapi-typescript a.yaml "$@"; }\n${numbered(size, (index) => `false && gen() { echo ${index}; }\n{ gen() { echo ${index}; }; } &\nF=--enum &\ngen -it\n`)}`,
  });

export const ROUND25_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "Makefile header names through chained variables": { base: 250, run: makeHeaderChain },
  "Makefile rules frozen by a kept header value": { base: 125, run: makeFrozenRules },
  "Makefile templates that eval calls": { base: 125, run: makeTemplates },
  "environment-file writes the tool cannot read": { base: 125, run: unreadEnvWrites },
  "find expressions with operators and groups": { base: 250, run: findExpressions },
  "TOML arrays of every string form": { base: 250, run: tomlForms },
  "aliases of an anchored command list": { base: 250, run: anchoredLists },
  "a function redefined before each call": { base: 125, run: redefinedFunction },
  "guarded and background definitions before each call": {
    base: 125,
    run: guardedRedefinitions,
  },
};
