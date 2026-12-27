import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Growth cases of YAML aliases (step 3, review round 5). Each alias gave the values of its node
 * again with its own paths, so a chain of anchors that each use the one before was cubic work,
 * one big anchor used at every job was the anchor's size times the jobs, and anchors of two
 * aliases each doubled at every level. A budget then refused such files, real configs among
 * them. Now each node is read once per use class (config-documents.ts, ADR-048): the work is
 * linear in the text and the aliases.
 */

const BASE = 1000;
const STEP_BASE = 200;
/** Larger: below 2000 levels the linear work of the value chain hides its square work. */
const CHAIN_BASE = 2000;
const GENERATOR = "npx openapi-typescript a.yaml -o out.ts";

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

/** Anchors that each hold a list with the one before: `x2: &a2 [*a1]`. */
const aliasChain = (size: number): Promise<number> => {
  const anchors = numbered(size, (index) => `x${index + 1}: &a${index + 1} [*a${index}]\n`);
  const steps = `jobs:\n  a:\n    steps:\n      - run: ${GENERATOR}\n`;
  return stepsOf({ ".github/workflows/x.yml": `x0: &a0 [v]\n${anchors}${steps}` });
};

/** Anchors that each merge the one before: `x2: &a2 {<<: *a1}`. */
const mergeChain = (size: number): Promise<number> => {
  const anchors = numbered(size, (index) => `x${index + 1}: &a${index + 1}\n  <<: *a${index}\n`);
  const steps = `jobs:\n  a:\n    steps:\n      - <<: *a${size}\n        run: ${GENERATOR}\n`;
  return stepsOf({ ".github/workflows/x.yml": `x0: &a0 {run: echo}\n${anchors}${steps}` });
};

/** Anchors of two aliases of the one before: the values double at each level. */
const doublingChain = (size: number): Promise<number> => {
  const anchors = numbered(
    size,
    (index) => `a${index + 1}: &a${index + 1}\n  l: *a${index}\n  r: *a${index}\n`,
  );
  const job = `job:\n  script:\n    - ${GENERATOR}\n`;
  return stepsOf({ ".gitlab-ci.yml": `a0: &a0 {script: [echo]}\n${anchors}${job}` });
};

/** GitLab jobs that each merge one block of `size / 4` lines: the reviewer's `.defaults`. */
const mergedDefaults = (size: number): Promise<number> => {
  const lines = numbered(size / 4, (index) => `    - echo step ${index}\n`);
  const defaults = `.defaults: &defaults\n  image: node:22\n  before_script:\n${lines}`;
  const jobs = numbered(size, (index) => `job${index}:\n  <<: *defaults\n  stage: test\n`);
  return stepsOf({ ".gitlab-ci.yml": `${defaults}  script:\n    - ${GENERATOR}\n${jobs}` });
};

/** Compose services that each merge one block of `size / 4` variables and a command. */
const mergedServiceBlock = (size: number): Promise<number> => {
  const variables = numbered(size / 4, (index) => `    V${index}: v${index}\n`);
  const common = `x-common: &common\n  image: node:22\n  environment:\n${variables}`;
  const services = numbered(
    size,
    (index) => `  s${index}:\n    <<: *common\n    container_name: s${index}\n`,
  );
  const text = `${common}  command: ${GENERATOR}\nservices:\n${services}`;
  return stepsOf({ "compose.yaml": text });
};

/** One list of `size / 4` scripts that `size` jobs each use as their own script. */
const sharedScriptList = (size: number): Promise<number> => {
  const lines = numbered(size / 4, (index) => `  - echo ${index}\n`);
  const jobs = numbered(size, (index) => `job${index}:\n  script: *setup\n`);
  return stepsOf({ ".gitlab-ci.yml": `.setup: &setup\n${lines}  - ${GENERATOR}\n${jobs}` });
};

/** One list that a list holds `size` times as its items. */
const listOfOneList = (size: number): Promise<number> => {
  const items = numbered(size / 4, (index) => `  - a${index}\n`);
  const uses = numbered(size, () => "    - *list\n");
  const job = `job:\n  script:\n${uses}    - ${GENERATOR}\n`;
  return stepsOf({ ".gitlab-ci.yml": `.list: &list\n${items}${job}` });
};

/** GitLab jobs that each alias one `parallel` block of `size / 4` matrix values. */
const sharedParallelMatrix = (size: number): Promise<number> => {
  const values = numbered(size / 4, (index) => `        - v${index}\n`);
  const block = `.p: &p\n  matrix:\n    - TOOL:\n${values}        - openapi-typescript\n`;
  const jobs = numbered(
    size,
    (index) => `job${index}:\n  parallel: *p\n  script: [npx $TOOL a.yaml]\n`,
  );
  return stepsOf({ ".gitlab-ci.yml": `${block}${jobs}` });
};

/** GitHub jobs that each alias one strategy of `size / 4` matrix values. */
const sharedStrategy = (size: number): Promise<number> => {
  const values = numbered(size / 4, (index) => `      - v${index}\n`);
  const block = `x-s: &s\n  matrix:\n    tool:\n${values}      - openapi-typescript\n`;
  const run = ["npx $", "{{ matrix.tool }} a.yaml"].join("");
  const jobs = numbered(
    size,
    (index) => `  job${index}:\n    strategy: *s\n    steps:\n      - run: ${run}\n`,
  );
  return stepsOf({ ".github/workflows/x.yml": `${block}jobs:\n${jobs}` });
};

/** GitLab jobs that each reference one list of `size / 4` commands (`!reference`). */
const sharedReference = (size: number): Promise<number> => {
  const lines = numbered(size / 4, (index) => `    - echo ${index}\n`);
  const jobs = numbered(size, (index) => `job${index}:\n  script: [!reference [.d, cmds]]\n`);
  return stepsOf({ ".gitlab-ci.yml": `.d:\n  cmds:\n${lines}    - ${GENERATOR}\n${jobs}` });
};

/** GitLab references that each use the one before twice: the values double at each level. */
const doublingReferences = (size: number): Promise<number> => {
  const levels = numbered(
    size,
    (index) => `.r${index + 1}:\n  l: !reference [.r${index}]\n  r: !reference [.r${index}]\n`,
  );
  const job = `job:\n  script:\n    - ${GENERATOR}\n`;
  return stepsOf({ ".gitlab-ci.yml": `.r0: {script: [echo]}\n${levels}${job}` });
};

/** A chain of anchored lists that each hold an alias of the one before, run by a script. */
const aliasListChain = (size: number): Promise<number> => {
  const links = numbered(size, (index) => `.a${index + 1}: &a${index + 1}\n  - *a${index}\n`);
  const job = `job:\n  script: *a${size}\n`;
  return stepsOf({ ".gitlab-ci.yml": `.a0: &a0\n  - ${GENERATOR}\n${links}${job}` });
};

/** Like `aliasListChain`, with a command of its own at each level: N values, N levels deep. */
const aliasListChainWithValues = (size: number): Promise<number> => {
  const links = numbered(
    size,
    (index) => `.a${index + 1}: &a${index + 1}\n  - *a${index}\n  - echo ${index}\n`,
  );
  const job = `job:\n  script: *a${size}\n`;
  return stepsOf({ ".gitlab-ci.yml": `.a0: &a0\n  - ${GENERATOR}\n${links}${job}` });
};

/**
 * A value at each level of a chain once carried its whole key path as an array, so the values'
 * paths held N^2/2 keys. A value now has a parent-linked place, and the readers read its owner,
 * list and first keys from the place (config-tree.ts, ADR-048 step 5).
 */
const VALUE_CHAIN = "a chain of aliased lists with a command at each level";

/** An image whose entrypoint runs the generator, so a service's command reaches it. */
const GENERATOR_IMAGE = 'FROM node:22\nENTRYPOINT ["npx", "openapi-typescript"]\n';

/**
 * Round 20: Compose services that each use one build of `size / 4` arguments, or one command of
 * `size / 4` words: each alias once gave the node's strings again at its service.
 */
const sharedComposeNode = (node: string, use: string) => (size: number) => {
  const words = numbered(
    size / 4,
    (index) => `    - ${index % 2 === 0 ? "-it" : `A${index}=-it`}\n`,
  );
  const services = numbered(size, (index) => `  s${index}:\n    image: i${index}\n${use}`);
  const text = `x-node: &node\n${node}${words}services:\n${services}`;
  return stepsOf({ "compose.yaml": text, Dockerfile: GENERATOR_IMAGE });
};

export const ALIAS_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "YAML anchors that each hold the one before": { base: BASE, run: aliasChain },
  "YAML anchors that each merge the one before": { base: BASE, run: mergeChain },
  "YAML anchors that each use the one before twice": { base: BASE, run: doublingChain },
  "GitLab jobs that each merge one block of lines": { base: BASE, run: mergedDefaults },
  "Compose services that each merge one block of variables": {
    base: BASE,
    run: mergedServiceBlock,
  },
  "Compose services that each use one build with many arguments": {
    base: BASE,
    run: sharedComposeNode("  context: .\n  args:\n", "    build: *node\n"),
  },
  "Compose services that each use one long command": {
    base: BASE,
    run: sharedComposeNode("  build: .\n  command:\n", "    <<: *node\n"),
  },
  "GitLab jobs that each use one script list": { base: BASE, run: sharedScriptList },
  "a list that holds one aliased list many times": { base: BASE, run: listOfOneList },
  // Each job gets a step, which costs far more than a value: a smaller base keeps the run short.
  "GitLab jobs that each alias one parallel matrix": {
    base: STEP_BASE,
    run: sharedParallelMatrix,
  },
  "GitHub jobs that each alias one strategy": { base: STEP_BASE, run: sharedStrategy },
  "GitLab jobs that each reference one command list": { base: BASE, run: sharedReference },
  "a chain of aliased lists that a GitLab script runs": { base: BASE, run: aliasListChain },
  [VALUE_CHAIN]: { base: CHAIN_BASE, run: aliasListChainWithValues },
  "GitLab references that each use the one before twice": {
    base: BASE,
    run: doublingReferences,
  },
};
