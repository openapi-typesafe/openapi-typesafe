import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { usedDocumentValues } from "../../src/domain/config-documents.js";
import { migrateDockerfile } from "../../src/domain/dockerfile-migration.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";
import type { GrowthCase } from "./growth-cases.js";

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
const writesAndRuns = (size: number): number =>
  stepCount(
    migrateDockerfile(
      `FROM x\n${numbered(size, (index) => `RUN echo '${GENERATOR}' > /f${index}.sh\nRUN sh /f${index}.sh\n`)}`,
      "Dockerfile",
    ),
  );

/** The steps of one CI job that each run a file of their own. */
const stepsOfDistinctFiles = (size: number): number => {
  const steps = numbered(size, (index) => `      - run: sh f${index}.sh\n`);
  const text = `jobs:\n  a:\n    steps:\n      - run: echo ${GENERATOR}\n${steps}`;
  const read = createYamlTextReader().read(text);
  const strings = read.kind === "read" ? usedDocumentValues(read.documents) : [];
  return stepCount(migrateYamlCommands(text, "ci.yml", strings));
};

export const FILE_SYSTEM_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "RUN lines that each run a file of their own": { base: BASE, run: runsOfDistinctFiles },
  "RUN lines that write a file and run it": { base: BASE, run: writesAndRuns },
  "steps of a CI job that each run a file of their own": { base: BASE, run: stepsOfDistinctFiles },
};
