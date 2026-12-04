import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { usedDocumentValues } from "../../src/domain/config-documents.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { DEFAULT_YAML_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";
import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Inputs with many shells of one file system (shared-file-runs.ts). The first version copied
 * the list of the files that later shells run for each shell, so n shells that each run their
 * own file did square work: 5 to 10 s for 10,000 RUN lines.
 */

const BASE = 1000;
const GENERATOR = "npx openapi-typescript a.yaml";
const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

const stepCount = (migrated: { readonly manualSteps: readonly unknown[] }): number =>
  migrated.manualSteps.length;

/** RUN lines that each run a file of their own, after one that names the generator. */
const runsOfDistinctFiles = (size: number): number =>
  stepCount(
    migrateDockerfile(
      `FROM x\nRUN echo ${GENERATOR}\n${numbered(size, (index) => `RUN sh /f${index}.sh\n`)}`,
      "Dockerfile",
    ),
  );

/** Pairs of RUN lines: one writes a file, the next runs it. */
const writesAndRuns = (size: number): number => {
  const pair = (index: number): string =>
    `RUN echo '${GENERATOR}' > /f${index}.sh\nRUN sh /f${index}.sh\n`;
  return stepCount(migrateDockerfile(`FROM x\n${numbered(size, pair)}`, "Dockerfile"));
};

/** The steps of one CI job that each run a file of their own. */
const stepsOfDistinctFiles = (size: number): number => {
  const steps = numbered(size, (index) => `      - run: sh f${index}.sh\n`);
  const text = `jobs:\n  a:\n    steps:\n      - run: echo ${GENERATOR}\n${steps}`;
  const read = createYamlTextReader().read(text);
  const strings =
    read.kind === "read"
      ? usedDocumentValues(read.documents, aliasUseClass(DEFAULT_YAML_FILE))
      : [];
  return stepCount(migrateYamlCommands(text, "ci.yml", strings));
};

/** Stages that each start from the one before, the last one running a written file. */
const chainedStages = (size: number): number => {
  const stages = numbered(size, (index) => `FROM s${index} AS s${index + 1}\nWORKDIR d${index}\n`);
  const text = `FROM node AS s0\nRUN echo '${GENERATOR}' > /g.sh\n${stages}RUN sh /g.sh\n`;
  return stepCount(migrateDockerfile(text, "Dockerfile"));
};

/** Recipes that each depend on the next, the last one writing a file the first runs. */
const chainedRecipes = (size: number): number => {
  const recipes = numbered(size, (index) => `r${index}: r${index + 1}\n    sh g${index}.sh\n`);
  const last = `r${size}:\n    echo '${GENERATOR}' > g0.sh\n`;
  return stepCount(migrateJustfile(`${recipes}${last}`, "justfile"));
};

/**
 * A WORKDIR of `size` folders and `size` files written in it, then `last`. Each path resolved
 * against the deep directory once cost its depth, and the look up of the folders that run
 * sliced a prefix at every `/`: 59 s at 8000 folders (review round 3).
 */
const deepWorkdir =
  (last: string) =>
  (size: number): number => {
    const folder = numbered(size, (index) => `/d${index}`);
    const writes = numbered(size, (index) => `RUN echo '${GENERATOR}' > f${index}.sh\n`);
    return stepCount(
      migrateDockerfile(`FROM x\nWORKDIR ${folder}\n${writes}${last}`, "Dockerfile"),
    );
  };

/** Stages that each copy a file of the one before and run it (review round 3, df-copy-chain). */
const copyChain = (size: number): number => {
  const stage = (index: number): string =>
    `FROM x AS s${index + 1}\nCOPY --from=s${index} /f.sh /f.sh\nRUN sh /f.sh\n`;
  const text = `FROM x AS s0\nRUN echo x > /f.sh\n${numbered(size, stage)}RUN ${GENERATOR}\n`;
  return stepCount(migrateDockerfile(text, "Dockerfile"));
};

/** Stages that each write a file and copy the whole stage before; only the last runs one. */
const rootCopyChain = (size: number): number => {
  const stage = (index: number): string =>
    `FROM x AS s${index + 1}\nRUN echo '${GENERATOR}' > /f${index}.sh\nCOPY --from=s${index} / /\n`;
  const text = `FROM x AS s0\n${numbered(size, stage)}RUN sh /other.sh\n`;
  return stepCount(migrateDockerfile(text, "Dockerfile"));
};

/** Stages that each write a file and copy the stage before into a folder; one file runs. */
const folderCopyChain = (size: number): number => {
  const stage = (index: number): string =>
    `FROM x AS s${index + 1}\nRUN echo '${GENERATOR}' > /f${index}.sh\n` +
    `COPY --from=s${index} / /prev\n`;
  const text = `FROM x AS s0\n${numbered(size, stage)}RUN sh /other.sh\n`;
  return stepCount(migrateDockerfile(text, "Dockerfile"));
};

/**
 * Stages that each copy the folder of the stage before into a folder of their own; the file
 * that the first writes runs in the last, so a query follows the whole chain.
 */
const folderPathChain = (size: number): number => {
  const stage = (index: number): string =>
    `FROM x AS s${index + 1}\nCOPY --from=s${index} /p${index}/ /p${index + 1}/\n`;
  const first = `FROM x AS s0\nRUN echo '${GENERATOR}' > /p0/f.sh\n`;
  const text = `${first}${numbered(size, stage)}RUN sh /p${size}/f.sh\n`;
  return stepCount(migrateDockerfile(text, "Dockerfile"));
};

/** Recipes that each call the next with an argument that fills the path it writes. */
const recipesWithArguments = (size: number): number => {
  const recipe = (index: number): string =>
    `r${index} f="g${index}.sh": (r${index + 1} "h${index}.sh")\n` +
    `    #!/bin/sh\n    echo '${GENERATOR}' > {{f}}\n    sh x${index}.sh\n`;
  return stepCount(migrateJustfile(`${numbered(size, recipe)}r${size} f:\n    true\n`, "justfile"));
};

/**
 * Compose files that include each other in one cycle; the first defines a service. Each file
 * gets the services of the others: once found from each file's list of the others, square work.
 */
const composeIncludeCycle = (size: number): Promise<number> => {
  const name = (index: number): string => (index === 0 ? "compose.yaml" : `c${index}.yaml`);
  const include = (index: number): string => `include: [${name((index + 1) % size)}]\n`;
  const files = Object.fromEntries(
    Array.from({ length: size }, (_, index) => [name(index), include(index)]),
  );
  const first = `${include(0)}services:\n  a:\n    command: ${GENERATOR}\n`;
  return stepsOf({ ...files, "compose.yaml": first });
};

/**
 * Compose services that each extend the next; the last runs the generator. Each service once
 * walked the chain to its end with a copied set of the services seen: cubic work.
 */
const composeExtendsChain = (size: number): Promise<number> => {
  const service = (index: number): string => `  s${index}:\n    extends: s${index + 1}\n`;
  const last = `  s${size}:\n    image: node\n    command: ${GENERATOR}\n`;
  return stepsOf({ "compose.yaml": `services:\n${numbered(size, service)}${last}` });
};

export const FILE_SYSTEM_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "RUN lines that each run a file of their own": { base: BASE, run: runsOfDistinctFiles },
  "RUN lines that write a file and run it": { base: BASE, run: writesAndRuns },
  "steps of a CI job that each run a file of their own": { base: BASE, run: stepsOfDistinctFiles },
  "stages that each start from the one before": { base: BASE, run: chainedStages },
  "recipes that each depend on the next": { base: BASE, run: chainedRecipes },
  "recipes that each call the next with an argument": { base: BASE, run: recipesWithArguments },
  "stages that each copy a file of the one before": { base: BASE, run: copyChain },
  "stages that each copy the whole stage before": { base: BASE, run: rootCopyChain },
  "stages that each copy the stage before into a folder": { base: BASE, run: folderCopyChain },
  "stages that each copy the folder of the stage before": { base: BASE, run: folderPathChain },
  "Compose files that include each other in one cycle": { base: BASE, run: composeIncludeCycle },
  "Compose services that each extend the next": { base: BASE, run: composeExtendsChain },
  "files written in a deep WORKDIR that nothing runs": { base: BASE, run: deepWorkdir("") },
  "files written in a deep WORKDIR, then another file run": {
    base: BASE,
    run: deepWorkdir("RUN sh /zz/a.sh\n"),
  },
  "files written in a deep WORKDIR, then a folder run": {
    base: BASE,
    run: deepWorkdir("RUN sh /zz/*\n"),
  },
};
