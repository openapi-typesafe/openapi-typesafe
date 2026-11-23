import { CliGeneratorRunner } from "../adapters/cli-generator-runner.ts";
import { remeasureSlowCases } from "../application/use-cases/remeasure-slow-cases.ts";
import {
  ALL_OPTION_SETS_SELECTOR,
  OPT_IN_OPTION_SETS_SELECTOR,
  selectOptionSets,
} from "../domain/option-matrix.ts";
import { readLabels, readManifest } from "./command-inputs.ts";
import type { HarnessContainer } from "./container.ts";
import { HARNESS_DEFAULTS, HarnessCommand, requireOption } from "./settings.ts";
import { printLine } from "./terminal.ts";

function generatorRunner(container: HarnessContainer, cli: string | undefined, option: string) {
  const path = requireOption(cli, option, HarnessCommand.Remeasure);
  return new CliGeneratorRunner(container.resolvePath(path));
}

/**
 * `remeasure --golden <label> --golden-cli <cli> --candidate <label> --cli <cli>`: time the
 * too-slow cases again, one at a time. Every case and option set is known, so the stored results
 * of any corpus, shard or option sets are found without repeating those options. Exit code 0: the
 * re-measurement is an input of `compare`, not a finding.
 */
export async function runRemeasure(container: HarnessContainer): Promise<0> {
  const { settings } = container;
  const manifest = await readManifest(container);
  const remeasurements = await remeasureSlowCases(
    {
      cache: container.cache,
      eraser: container.eraser,
      goldenRunner: generatorRunner(container, settings.goldenCli, "golden-cli"),
      candidateRunner: generatorRunner(container, settings.cli, "cli"),
      logger: container.logger,
    },
    {
      ...readLabels(container, HarnessCommand.Remeasure),
      entries: manifest.entries,
      optionSets: selectOptionSets([ALL_OPTION_SETS_SELECTOR, OPT_IN_OPTION_SETS_SELECTOR]),
      budgetMs: HARNESS_DEFAULTS.remeasureBudgetMs,
    },
  );
  printLine(`Remeasure: ${remeasurements.length} cases re-measured`);
  return 0;
}
