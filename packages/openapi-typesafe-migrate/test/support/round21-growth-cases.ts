import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * The growth shapes of the twenty-first review: docker and Compose runs, YAML merge keys, runner
 * strings, unread run configs, matrix jobs, folder-changing functions in loops, `extends` chains,
 * include chains, and a chain of sourced files with a function each, which was quadratic (54 s
 * at 8,000 files: each file copied the functions of its whole chain, and each asked for all the
 * files above it as callers).
 */

const DEPENDENCIES = { "openapi-typescript": "^7" };
const GENERATOR_ENTRYPOINT = 'FROM node:22\nENTRYPOINT ["npx", "openapi-typescript"]\n';

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

const files = (size: number, path: (index: number) => string, text: (index: number) => string) =>
  Object.fromEntries(Array.from({ length: size }, (_, index) => [path(index), text(index)]));

/** A chain of `size` sourced files that each define a function calling the next one's. */
const sourcedFunctionChain = (size: number) =>
  stepsOf({
    "gen.sh": ". ./s0.sh\nf0 -it\n",
    ...files(
      size,
      (index) => `s${index}.sh`,
      (index) =>
        index === size - 1
          ? `f${index}() { npx openapi-typescript a.yaml "$@"; }\n`
          : `. ./s${index + 1}.sh\nf${index}() { f${index + 1} "$@"; }\n`,
    ),
  });

/** `size` docker runs of a built generator image, each with its own options. */
const dockerRuns = (size: number) =>
  stepsOf({
    Dockerfile: GENERATOR_ENTRYPOINT,
    "gen.sh": `docker build -t gen .\n${numbered(
      size,
      (index) => `docker run --rm -e X${index}=1 -v d${index}:/w gen a${index}.yaml -it\n`,
    )}`,
  });

/** `size` Compose services of a generator image, each run by name and by image. */
const composeRuns = (size: number) =>
  stepsOf({
    Dockerfile: GENERATOR_ENTRYPOINT,
    "compose.yaml": `services:\n${numbered(
      size,
      (index) => `  s${index}:\n    build: .\n    image: img${index % 7}\n`,
    )}`,
    "gen.sh": numbered(
      size,
      (index) => `docker compose run --rm s${index} a.yaml -it\ndocker run img${index % 7} b -it\n`,
    ),
  });

/** A chain of `size` merge keys that `size` services' build arguments use. */
const composeMerges = (size: number) =>
  stepsOf({
    Dockerfile: "FROM node:22\nARG FLAGS=--alphabetize\nRUN npx openapi-typescript a.yaml $FLAGS\n",
    "compose.yaml": `x-a0: &a0\n  FLAGS: -it\n${numbered(
      size,
      (index) => `x-a${index + 1}: &a${index + 1}\n  <<: *a${index}\n`,
    )}services:\n${numbered(
      size,
      (index) => `  s${index}:\n    build:\n      context: .\n      args:\n        <<: *a${size}\n`,
    )}`,
  });

/** `size` scripts that concurrently runs with a placeholder for its flags. */
const runnerStrings = (size: number) => {
  const scripts = Object.fromEntries(
    Array.from({ length: size }, (_, index) => [`g:${index}`, `npx openapi-typescript a${index}`]),
  );
  const gen = `concurrently -P ${numbered(size, (index) => `"npm:g:${index} -- {1}" `)}-- -it`;
  return stepsOf({
    "package.json": JSON.stringify({ devDependencies: DEPENDENCIES, scripts: { ...scripts, gen } }),
  });
};

/** `size` run configs the tool does not read, each of comments, URLs and prose. */
const unreadConfigs = (size: number) =>
  stepsOf(
    files(
      size,
      (index) => `f${index}/fly.toml`,
      () =>
        numbered(
          20,
          (line) => `# c${line} openapi-typescript\nw${line} = "https://x/openapi-typescript"\n`,
        ),
    ),
  );

/** `size` functions that change the folder, each called in one loop between script calls. */
const loopFolderFunctions = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: DEPENDENCIES,
      workspaces: ["web"],
      scripts: { g: "npx openapi-typescript a.yaml" },
    }),
    "gen.sh": `${numbered(size, (index) => `go${index}() { cd d${index}; }\n`)}for i in 1 2; do\n${numbered(
      size,
      (index) => `  npm run g -- -it\n  go${index}\n`,
    )}done\n`,
  });

/** A Compose file of `size` services that each extend the one before. */
const composeExtends = (size: number) =>
  stepsOf({
    Dockerfile: GENERATOR_ENTRYPOINT,
    "compose.yaml": `services:\n  s0:\n    build: .\n${numbered(
      size,
      (index) => `  s${index + 1}:\n    extends: s${index}\n    command: a.yaml -it\n`,
    )}`,
  });

/** Makefiles whose recipes print `size` nested `$(info …)` calls. */
const nestedPrints = (size: number) =>
  stepsOf({
    Makefile: `gen:\n\t${"$(info ".repeat(size)}openapi-typescript${")".repeat(size)}\n`,
  });

export const ROUND21_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a chain of sourced files that each define a function": { base: 250, run: sourcedFunctionChain },
  "docker runs of a built generator image": { base: 250, run: dockerRuns },
  "Compose runs of generator services by name and image": { base: 250, run: composeRuns },
  "a chain of Compose merge keys under many services": { base: 250, run: composeMerges },
  "runner strings with a placeholder for the flags": { base: 250, run: runnerStrings },
  "unread run configs of comments and URLs": { base: 125, run: unreadConfigs },
  "folder-changing functions called in a loop": { base: 250, run: loopFolderFunctions },
  "a chain of Compose services that each extend the one before": { base: 250, run: composeExtends },
  "nested make prints": { base: 500, run: nestedPrints },
};
