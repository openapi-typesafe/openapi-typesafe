import { describe, expect, it } from "vitest";
import { bash5For, type Skipper } from "../support/bash-oracle.js";
import { migratedMakefile } from "../support/gnu-make.js";
import { justFor } from "../support/just-oracle.js";
import {
  generatorRuns,
  getsOldFlag,
  isMixedRun,
  type RunnerPrograms,
  withNewNames,
} from "../support/runner-oracle.js";
import {
  RUNNER_KINDS,
  type RunnerKind,
  type RunnerProject,
  runnerProjects,
} from "../support/runner-projects.js";

/**
 * The call graph against the real npm and just: projects whose scripts, files and recipes call
 * each other run before and after the migration. The worst defect is a silent mixed run, the new
 * generator with an old flag and no step, so none may stand; and the migration changes no word
 * but the names it renames. A clean project (no old flag reaches the generator) should be
 * renamed: the share is a floor, for a word the graph cannot prove may keep the name. A small random
 * sample has any share, so the floors hold for the fixed seed alone.
 */

/** The seed that the floors are measured on; CI adds the date as another one. */
const FIXED_SEED = 19;
const SEEDS = [...new Set([FIXED_SEED, Number(process.env.ORACLE_SAMPLE_SEED ?? FIXED_SEED)])];
const CASES = SEEDS.flatMap((seed) => RUNNER_KINDS.map((kind) => ({ kind, seed })));
/** The wrappers have more forms, and each project takes less time. */
const PROJECTS_PER_KIND: Readonly<Record<RunnerKind, number>> = {
  manifest: 30,
  wrapper: 40,
  just: 30,
  import: 30,
};
const MIN_RUN_SHARE = 0.3;
/**
 * The least share of clean projects whose generator is renamed. A word of a recipe's own line
 * (`{{a}}`) keeps the name by design (migrate-call-graph.md), so just has a lower one.
 */
const MIN_CLEAN_RENAMED: Readonly<Record<RunnerKind, number>> = {
  manifest: 0.5,
  wrapper: 0.3,
  just: 0.2,
  import: 0.1,
};
/** Each project starts npm or just several times: about 1 s. */
const FUZZ_TIMEOUT_MS = 170_000;

const programsFor = (kind: RunnerKind, context: Skipper): RunnerPrograms => ({
  bash: bash5For(context),
  just: kind === "manifest" || kind === "wrapper" ? undefined : justFor(context),
});

/** What the migration of one project did to its runs. */
async function checked(project: RunnerProject, programs: RunnerPrograms) {
  const before = generatorRuns(project, programs);
  if (before.length === 0) {
    return { isRun: false, isClean: false, isRenamed: false, problems: [] };
  }
  const { files, allSteps } = await migratedMakefile(project, {});
  const after = generatorRuns(files, programs);
  const isChanged = after.map(withNewNames).join("\n") !== before.map(withNewNames).join("\n");
  const problems = [
    ...(allSteps.length === 0 && after.some(isMixedRun) ? ["a mixed run without a step"] : []),
    ...(isChanged ? ["the generator gets other words"] : []),
  ].map((problem) => `${problem}\n${JSON.stringify(project, null, 1)}\n${after.join("\n")}`);
  const isClean = !before.some(getsOldFlag);
  return { isRun: true, isClean, isRenamed: after.join() !== before.join(), problems };
}

describe("the call graph against npm and just", () => {
  it.for(CASES)(
    "migrateProject of random $kind projects of seed $seed leaves no silent mixed run",
    { timeout: FUZZ_TIMEOUT_MS },
    async ({ kind, seed }, context) => {
      const programs = programsFor(kind, context);

      const results = [];
      for (const project of runnerProjects(kind, seed, PROJECTS_PER_KIND[kind])) {
        results.push(await checked(project, programs));
      }

      expect(results.flatMap(({ problems }) => problems)).toEqual([]);
      if (seed !== FIXED_SEED) {
        return;
      }
      const run = results.filter(({ isRun }) => isRun);
      const clean = run.filter(({ isClean }) => isClean);
      expect(run.length / results.length).toBeGreaterThanOrEqual(MIN_RUN_SHARE);
      expect(clean.filter(({ isRenamed }) => isRenamed).length / clean.length).toBeGreaterThan(
        MIN_CLEAN_RENAMED[kind],
      );
    },
  );
});
