import { CliGeneratorRunner } from "../adapters/cli-generator-runner.ts";
import { NodeDirectoryLister } from "../adapters/node-directory-lister.ts";
import { NodeFileStore } from "../adapters/node-file-store.ts";
import { TypeScriptIdentityChecker } from "../adapters/typescript-identity-checker.ts";
import { TypeScriptOutputCompiler } from "../adapters/typescript-output-compiler.ts";
import { TypeScriptWidenedEnumValuesFinder } from "../adapters/typescript-widened-enum-values-finder.ts";
import { selectIntentionalDifferences } from "../application/comparison-scope.ts";
import { decodeDependentsManifest } from "../application/dependents-codecs.ts";
import { REPOSITORY_PATHS } from "../application/layout.ts";
import { buildManifest } from "../application/use-cases/build-manifest.ts";
import { checkDependents } from "../application/use-cases/check-dependents.ts";
import {
  checkGate,
  countComparisonGate,
  countOptInGate,
  isGateCountClean,
} from "../application/use-cases/check-gate.ts";
import { checkOptInOutputs } from "../application/use-cases/check-opt-in-outputs.ts";
import { compareOutputs } from "../application/use-cases/compare-outputs.ts";
import { FetchStatus, fetchCorpus } from "../application/use-cases/fetch-corpus.ts";
import { generateOutputs } from "../application/use-cases/generate-outputs.ts";
import { mergeShardResults } from "../application/use-cases/merge-shard-results.ts";
import { packCandidatePackages } from "../application/use-cases/pack-candidate-packages.ts";
import { renderReport } from "../application/use-cases/render-report.ts";
import { writeShardWeights } from "../application/use-cases/write-shard-weights.ts";
import type { CorpusEntry } from "../domain/corpus-entry.ts";
import { selectCorpusSubset } from "../domain/corpus-subset.ts";
import type { DependentProject } from "../domain/dependent-project.ts";
import {
  DependentStatus,
  isAcceptedStatus,
  summarizeDependents,
} from "../domain/dependent-result.ts";
import { HarnessError, HarnessErrorCode } from "../domain/errors.ts";
import {
  type IntentionalDifference,
  intentionalDifferences,
} from "../domain/intentional-differences.ts";
import type { CorpusManifest } from "../domain/manifest.ts";
import { summarizeOptInChecks } from "../domain/opt-in-check.ts";
import { buildOptInOptionSets, selectOptionSets } from "../domain/option-matrix.ts";
import { GenerationStatus } from "../domain/run-result.ts";
import { isNearTimeout } from "../domain/time-limits.ts";
import { readLabels, readManifest, readShardWeights } from "./command-inputs.ts";
import type { HarnessContainer } from "./container.ts";
import { describeComparisonCount, describeCount } from "./gate-lines.ts";
import { generatorTimeLimits, readReferenceDurations } from "./generation-limits.ts";
import { runRemeasure } from "./remeasure-command.ts";
import { HARNESS_DEFAULTS, HarnessCommand, requireOption } from "./settings.ts";
import { printLine } from "./terminal.ts";

/** Every intentional difference, the ones that read the types of a file with the TypeScript API. */
function allIntentionalDifferences(): readonly IntentionalDifference[] {
  return intentionalDifferences(new TypeScriptWidenedEnumValuesFinder().find);
}

/** The intentional differences a comparison applies: none with `--exact`. */
function comparisonIntentionalDifferences(
  container: HarnessContainer,
): readonly IntentionalDifference[] {
  return selectIntentionalDifferences(
    allIntentionalDifferences,
    container.settings.isExactComparison,
  );
}

/** Exit code of a command: 0 when everything it checked passed, 1 otherwise. */
export type ExitCode = 0 | 1;

function selectEntries(container: HarnessContainer, manifest: CorpusManifest): CorpusEntry[] {
  const { corpus } = container.settings;
  return corpus === "all" ? [...manifest.entries] : selectCorpusSubset(manifest.entries, corpus);
}

async function runManifest(container: HarnessContainer): Promise<ExitCode> {
  const manifest = await buildManifest(container, container.settings.apisGuruListUrl);
  printLine(`Manifest: ${manifest.entries.length} entries`);
  return 0;
}

async function runFetch(container: HarnessContainer): Promise<ExitCode> {
  const manifest = await readManifest(container);
  const { outcomes } = await fetchCorpus(container, manifest, {
    entries: selectEntries(container, manifest),
    concurrency: container.settings.concurrency ?? HARNESS_DEFAULTS.fetchConcurrency,
    retry: {
      attempts: HARNESS_DEFAULTS.retryAttempts,
      initialDelayMs: HARNESS_DEFAULTS.retryInitialDelayMs,
    },
    isHashUpdateAllowed: container.settings.isHashUpdateAllowed,
  });
  const counts = Object.values(FetchStatus).map(
    (status) => `${status}=${outcomes.filter((o) => o.status === status).length}`,
  );
  printLine(`Fetch: ${counts.join(" ")}`);
  const isClean = outcomes.every(
    (o) => o.status === FetchStatus.Cached || o.status === FetchStatus.Downloaded,
  );
  return isClean ? 0 : 1;
}

async function runGenerate(container: HarnessContainer): Promise<ExitCode> {
  const { settings } = container;
  const manifest = await readManifest(container);
  const cliPath = container.resolvePath(
    requireOption(settings.cli, "cli", HarnessCommand.Generate),
  );
  const results = await generateOutputs(
    {
      cache: container.cache,
      cacheLister: container.cacheLister,
      runner: new CliGeneratorRunner(cliPath),
      logger: container.logger,
    },
    {
      label: requireOption(settings.label, "label", HarnessCommand.Generate),
      entries: selectEntries(container, manifest),
      ...(settings.shard === undefined ? {} : { shard: settings.shard }),
      shardWeights: await readShardWeights(container.repository, settings.shard),
      optionSets: selectOptionSets(settings.optionSets),
      concurrency: settings.concurrency ?? HARNESS_DEFAULTS.workConcurrency,
      timeLimits: generatorTimeLimits(settings.timeoutMs),
      referenceDurations: await readReferenceDurations(container),
      timeoutRetries: HARNESS_DEFAULTS.generatorTimeoutRetries,
    },
  );
  const counts = Object.values(GenerationStatus).map(
    (status) => `${status}=${results.filter((r) => r.status === status).length}`,
  );
  const nearTimeout = results.filter(isNearTimeout).length;
  printLine(`Generate: ${counts.join(" ")} near-time-limit=${nearTimeout}`);
  // Failing documents are expected in a real-world corpus, so generation itself always succeeds.
  return 0;
}

async function runCompare(container: HarnessContainer): Promise<ExitCode> {
  const { settings } = container;
  const comparisons = await compareOutputs(
    {
      cache: container.cache,
      logger: container.logger,
      monotonicClock: () => performance.now(),
      intentionalDifferences: comparisonIntentionalDifferences(container),
      ...(settings.isTypeCheckEnabled
        ? {
            typeChecker: new TypeScriptIdentityChecker(),
            outputCompiler: new TypeScriptOutputCompiler(),
          }
        : {}),
    },
    {
      ...readLabels(container, HarnessCommand.Compare),
      concurrency: settings.concurrency ?? HARNESS_DEFAULTS.workConcurrency,
    },
  );
  const count = countComparisonGate(comparisons);
  printLine(`Compare: ${describeComparisonCount(count)}`);
  return isGateCountClean(count) ? 0 : 1;
}

/** Every opt-in option set found in the label's results is checked; `--option-sets` is not read. */
async function runCheckOptIn(container: HarnessContainer): Promise<ExitCode> {
  const { settings } = container;
  const checks = await checkOptInOutputs(
    {
      cache: container.cache,
      logger: container.logger,
      outputCompiler: new TypeScriptOutputCompiler(),
    },
    {
      label: requireOption(settings.label, "label", HarnessCommand.CheckOptIn),
      optionSets: buildOptInOptionSets(),
      concurrency: settings.concurrency ?? HARNESS_DEFAULTS.workConcurrency,
    },
  );
  for (const [optionSetId, counts] of summarizeOptInChecks(checks)) {
    const parts = Object.entries(counts).map(([status, count]) => `${status}=${count}`);
    printLine(`Opt-in ${optionSetId}: ${parts.join(" ")}`);
  }
  const count = countOptInGate(checks);
  printLine(`Check opt-in: ${describeCount(count, "regressions")}`);
  return isGateCountClean(count) ? 0 : 1;
}

async function runReport(container: HarnessContainer): Promise<ExitCode> {
  const report = await renderReport(
    { ...container, intentionalDifferences: comparisonIntentionalDifferences(container) },
    readLabels(container, HarnessCommand.Report),
  );
  const { byteIdentityRate, typeIdentityRate, keptTypeRate } = report.summary;
  printLine(
    `Report: byte identity ${byteIdentityRate}, type identity ${typeIdentityRate},` +
      ` kept types ${keptTypeRate}`,
  );
  return 0;
}

async function readDependents(container: HarnessContainer): Promise<DependentProject[]> {
  const text = await container.repository.readText(REPOSITORY_PATHS.dependents);
  if (text === undefined) {
    throw new HarnessError(
      HarnessErrorCode.StoredFileInvalid,
      `No ${REPOSITORY_PATHS.dependents} in the harness package`,
    );
  }
  const { projects } = decodeDependentsManifest(text);
  const selected = container.settings.projects;
  if (selected === undefined) {
    return [...projects];
  }
  const unknown = selected.filter((id) => !projects.some((project) => project.id === id));
  if (unknown.length > 0) {
    const message = `Unknown dependent projects: ${unknown.join(", ")}`;
    throw new HarnessError(HarnessErrorCode.SettingsInvalid, message);
  }
  return projects.filter((project) => selected.includes(project.id));
}

async function runDependents(container: HarnessContainer): Promise<ExitCode> {
  const projects = await readDependents(container);
  const timeoutMs = container.settings.timeoutMs ?? HARNESS_DEFAULTS.dependentStepTimeoutMs;
  const specs = await packCandidatePackages(
    { ...container, sources: container.packages },
    timeoutMs,
  );
  const results = await checkDependents(
    { ...container, intentionalDifferences: allIntentionalDifferences() },
    // Step outputs go next to the run log: `<log name without .jsonl>/<project>/<variant>/`.
    { projects, specs, timeoutMs, stepLogDirectory: container.logger.path.replace(/\.jsonl$/, "") },
  );
  const summary = summarizeDependents(results);
  printLine(
    `Dependents: ${DependentStatus.Passed}=${summary.passed} ` +
      `${DependentStatus.ExpectedFailure}=${summary.expectedFailures} ` +
      `${DependentStatus.Regressed}=${summary.regressed} ` +
      `${DependentStatus.StaleExpectation}=${summary.staleExpectations} ` +
      `${DependentStatus.BaselineFailed}=${summary.baselineFailed}`,
  );
  // A baseline failure and a stale expectation are problems too: the manifest entry no longer
  // checks what it says.
  return results.every((result) => isAcceptedStatus(result.status)) ? 0 : 1;
}

async function runMerge(container: HarnessContainer): Promise<ExitCode> {
  const directory = container.resolvePath(
    requireOption(container.settings.shards, "shards", HarnessCommand.Merge),
  );
  const summary = await mergeShardResults({
    ...container,
    shards: new NodeFileStore(directory),
    shardLister: new NodeDirectoryLister(directory),
  });
  printLine(`Merge: ${summary.shardCount} shards, ${summary.files.length} result files`);
  return 0;
}

/** Exit code 1 on any gate failure (`isGateCountClean`); `--label` adds the opt-in check. */
async function runGate(container: HarnessContainer): Promise<ExitCode> {
  const { label } = container.settings;
  const verdict = await checkGate(container.cache, {
    ...readLabels(container, HarnessCommand.Gate),
    ...(label === undefined ? {} : { optInLabel: label }),
  });
  printLine(`Gate compare: ${describeComparisonCount(verdict.comparison)}`);
  if (verdict.optIn !== null) {
    printLine(`Gate opt-in: ${describeCount(verdict.optIn, "regressions")}`);
  }
  return verdict.isPassed ? 0 : 1;
}

/** `shard-weights --labels <a,b>`: measure the entries from whole-corpus results of the labels. */
async function runShardWeights(container: HarnessContainer): Promise<ExitCode> {
  const { labels } = container.settings;
  if (labels === undefined) {
    const message = `The ${HarnessCommand.ShardWeights} command needs --labels`;
    throw new HarnessError(HarnessErrorCode.SettingsInvalid, message);
  }
  const weights = await writeShardWeights(container, labels);
  printLine(`Shard weights: ${weights.size} entries`);
  return 0;
}

/** Command table: a new command is a new entry here, not a new branch in `main`. */
export const COMMANDS: Readonly<
  Record<HarnessCommand, (container: HarnessContainer) => Promise<ExitCode>>
> = {
  [HarnessCommand.Manifest]: runManifest,
  [HarnessCommand.Fetch]: runFetch,
  [HarnessCommand.Generate]: runGenerate,
  [HarnessCommand.Remeasure]: runRemeasure,
  [HarnessCommand.Compare]: runCompare,
  [HarnessCommand.CheckOptIn]: runCheckOptIn,
  [HarnessCommand.Report]: runReport,
  [HarnessCommand.Dependents]: runDependents,
  [HarnessCommand.Merge]: runMerge,
  [HarnessCommand.Gate]: runGate,
  [HarnessCommand.ShardWeights]: runShardWeights,
};
