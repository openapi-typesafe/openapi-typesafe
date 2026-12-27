import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * GitHub steps that run `make` or `turbo run` (github-env-scripts.ts): each step asks for the
 * scripts its call runs, so the Makefile, its rules by target and the recipes a goal reaches,
 * and the tasks a turbo task depends on, are read once for all the steps (review round 14:
 * 32 s at 8,000 steps, each step read the whole Makefile again).
 */

const USE = "npx openapi-typescript a.yaml $FLAGS -it";
const MANIFEST = JSON.stringify({
  devDependencies: { "openapi-typescript": "^7" },
  workspaces: ["packages/*"],
});

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

/** A workflow of `size` steps that each run `call`, then use the flags. */
const workflow = (size: number, call: (index: number) => string): string =>
  "on: push\nenv:\n  FLAGS: --alphabetize\njobs:\n  a:\n    steps:\n" +
  numbered(size, (index) => `      - run: ${call(index)}\n      - run: ${USE}\n`);

/** A Makefile of a chain of `size` targets, where the last one writes nothing. */
const makeChain = (size: number): string =>
  `${numbered(size, (index) => `t${index}: t${index + 1}\n`)}t${size}:\n\techo hi\n`;

/** `size` steps that run `make` for the default goal of a long chain. */
const makeDefaultSteps = (size: number) =>
  stepsOf({
    Makefile: makeChain(size),
    ".github/workflows/a.yml": workflow(size, () => "make"),
  });

/** `size` steps that each run `make` for one goal of a long chain. */
const makeGoalSteps = (size: number) =>
  stepsOf({
    Makefile: makeChain(size),
    ".github/workflows/a.yml": workflow(size, () => "make t0"),
  });

/** `size` steps that each run a turbo task of a ring of `size` tasks that depend on the next. */
const turboRingSteps = (size: number) => {
  const tasks = numbered(size, (index) => `"t${index}":{"dependsOn":["t${(index + 1) % size}"]},`);
  const scripts = numbered(size, (index) => `"t${index}":"echo hi",`);
  return stepsOf({
    "package.json": MANIFEST,
    "turbo.json": `{"tasks":{${tasks.slice(0, -1)}}}`,
    "packages/web/package.json": `{"name":"web","scripts":{${scripts.slice(0, -1)}}}`,
    ".github/workflows/a.yml": workflow(size, (index) => `npx turbo run t${index}`),
  });
};

export const STEP_RUN_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "GitHub steps that each run make for the default goal of a long chain": {
    base: 250,
    run: makeDefaultSteps,
  },
  "GitHub steps that each run make for a goal of a long chain": { base: 250, run: makeGoalSteps },
  "GitHub steps that each run a turbo task of a ring of tasks": { base: 250, run: turboRingSteps },
};
