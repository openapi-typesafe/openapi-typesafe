import type { RedoclyConfig } from "../application/ports/redocly-config-source.js";
import { redactLocationSecrets } from "../domain/url-secrets.js";
import type { GeneratorOptions } from "../types.js";
import {
  type ApiSettings,
  apiFixNames,
  apiFlags,
  apiOutputOf,
  apiRefLimitOptions,
  OUTPUT_SETTING,
  unknownSettingWarnings,
} from "./api-settings.js";
import { type GeneratedApi, writeGeneratedApis } from "./api-writes.js";
import { ineffectiveFlagNotices } from "./cli-arguments.js";
import { ApiFailure, cliError } from "./cli-errors.js";
import {
  type CliRun,
  ensureOutputIsNotSchema,
  ensureOutputIsOwn,
  filesReadBy,
  fileUrlOf,
  type NamedFile,
  outputFileOf,
  parseLocationUrl,
  redoclyConfigFiles,
  resolveLocationUrl,
} from "./cli-output.js";
import { MULTIPLE_SCHEMAS_DOCS_URL } from "./docs-links.js";
import { fixOption } from "./fix-option.js";
import { type RefLimitOptions, refLimitOptions } from "./ref-limits.js";

/** The `apis` of a Redocly config: each API is generated into its `x-openapi-ts.output`. */

/** The key of an API's openapi-typesafe settings in `redocly.yaml`. */
const REDOCLY_CONFIG_KEY = "x-openapi-ts";

/** An API of the config as written: `root` and the settings are not checked yet. */
interface RedoclyApi {
  readonly name: string;
  readonly root: unknown;
  readonly settings: unknown;
}

function redoclyApisOf(redocly: RedoclyConfig): RedoclyApi[] {
  return Object.entries(redocly.apis ?? {}).map(([name, api]) => {
    const fields = api as Readonly<Record<string, unknown>>;
    return { name, root: fields.root, settings: fields[REDOCLY_CONFIG_KEY] };
  });
}

export function hasRedoclyApis(redocly: RedoclyConfig): boolean {
  return Object.keys(redocly.apis ?? {}).length > 0;
}

/**
 * The folder that locations in the config are relative to: the folder of the config file, or
 * the working directory without one. The folder, not the file, so that a `file:` URL with an
 * empty path (`file:`, `file:?x`) names that folder, as `""` and `file:.` do; against the file
 * URL it named `redocly.yaml` itself.
 */
function configRootOf(redocly: RedoclyConfig, cwd: URL): URL {
  return redocly.configFile ? new URL(".", fileUrlOf(redocly.configFile, cwd)) : cwd;
}

/** An API whose root and settings are usable, and the directory its paths are relative to. */
interface ApiTarget {
  readonly name: string;
  readonly root: string;
  readonly settings: ApiSettings;
  readonly configRoot: URL;
}

function isSettingsMap(value: unknown): value is ApiSettings {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The API with its settings. Fails with `CLI_CONFIG_OUTPUT_MISSING` when they have no `output`
 * key, and with `CLI_CONFIG_INVALID` when they are no map or `root` is no path or URL; only this
 * API then fails, the others are still generated. An `output` that is set but is no file path
 * (`""`, `0`, `false`) fails later with `CLI_CONFIG_INVALID` (`apiOutputOf`), not as missing.
 */
function apiTarget(api: RedoclyApi, configRoot: URL): ApiTarget {
  const { name, root, settings } = api;
  if (settings !== undefined && !isSettingsMap(settings)) {
    throw cliError("CLI_CONFIG_INVALID", `API ${name}: \`${REDOCLY_CONFIG_KEY}\` must be a map`);
  }
  if (settings === undefined || !(OUTPUT_SETTING in settings)) {
    throw cliError(
      "CLI_CONFIG_OUTPUT_MISSING",
      `API ${name} is missing an \`${REDOCLY_CONFIG_KEY}.output\` key. ` +
        `See ${MULTIPLE_SCHEMAS_DOCS_URL}`,
    );
  }
  if (typeof root !== "string" || root === "") {
    throw cliError(
      "CLI_CONFIG_INVALID",
      `API ${name}: \`root\` in redocly.yaml must be the path or URL of its schema`,
    );
  }
  return { name, root, settings, configRoot };
}

/**
 * What every API of a run shares: the config, the files of all APIs, and the reference limits of
 * the command line, which are checked once before any API, so an invalid flag fails the run once.
 */
interface ApiRun {
  readonly redocly: RedoclyConfig;
  readonly files: ConfigFiles;
  readonly refLimits: RefLimitOptions;
}

/**
 * The generator options of one API: its own settings win over the CLI's flags, and its own lint
 * rules in `redocly.yaml` over the root's (upstream used the root's only). A flag that has
 * no effect with the merged flags is named for this API, since its settings may turn on the flag
 * that the command line lacks, or set one that has no effect themselves.
 */
function apiOptions(run: CliRun, apiRun: ApiRun, target: ApiTarget): GeneratorOptions {
  const { name, settings, configRoot } = target;
  const flags = { ...run.args.generatorFlags, ...apiFlags(name, settings) };
  for (const notice of ineffectiveFlagNotices(flags)) {
    run.deps.console.notice(`API ${name}: ${notice}`);
  }
  return {
    ...flags,
    ...apiRun.refLimits,
    ...apiRefLimitOptions(name, settings, { configRoot, files: run.deps.files }),
    ...fixOption(apiFixNames(name, settings) ?? run.args.fix),
    redocly: run.deps.redoclyConfigs.forApi(apiRun.redocly, name),
  };
}

/** The schemas and outputs of every API of the config, keyed by API name for the outputs. */
interface ConfigFiles {
  readonly schemas: readonly NamedFile[];
  readonly outputs: ReadonlyMap<string, URL>;
}

/** The outputs of the other APIs, as `ensureOutputIsOwn` names them. */
function otherOutputs(files: ConfigFiles, apiName: string): NamedFile[] {
  return [...files.outputs]
    .filter(([name]) => name !== apiName)
    .map(([name, location]) => ({ name: `API ${name}`, location }));
}

/**
 * Generate the types of one API. Its output must not be a file the run reads before any API is
 * loaded (the root of any API, the Redocly config) nor another API's output.
 */
async function generateApi(run: CliRun, apiRun: ApiRun, target: ApiTarget): Promise<GeneratedApi> {
  const { files } = apiRun;
  for (const warning of unknownSettingWarnings(target.name, target.settings)) {
    run.deps.logger.warn(warning);
  }
  const output = apiOutputOf(target.name, target.settings);
  const outputFile = failingAsApi(target.name, () => {
    const file = outputFileOf(run, { source: target.name, output }, target.configRoot);
    ensureOutputIsNotSchema(run, file, files.schemas);
    ensureOutputIsOwn(run, file, otherOutputs(files, target.name));
    return file;
  });
  const source = failingAsApi(target.name, () =>
    resolveLocationUrl(target.root, target.configRoot),
  );
  const options = apiOptions(run, apiRun, target);
  try {
    const schema = { source, written: target.root };
    const types = await run.deps.generate(schema, options, target.name);
    return { name: target.name, outputFile, types };
  } catch (error) {
    throw new ApiFailure(target.name, error);
  }
}

/**
 * The result of a step of one API, whose failure is reported with the API's name. Errors of an
 * API's settings name the API in their own message and are not wrapped.
 */
function failingAsApi<T>(apiName: string, step: () => T): T {
  try {
    return step();
  } catch (error) {
    throw new ApiFailure(apiName, error);
  }
}

/**
 * The schema and the output of every API, and the config file itself. A location that is no
 * text or no valid URL is left out: it is no file that an output could be, and its own API fails
 * on it, not every API.
 */
function configFilesOf(run: CliRun, redocly: RedoclyConfig, apis: readonly RedoclyApi[]) {
  const configRoot = configRootOf(redocly, run.deps.cwd);
  const roots = apis.flatMap(({ name, root }) => {
    if (typeof root !== "string") {
      return [];
    }
    const location = parseLocationUrl(root, configRoot);
    return location
      ? [{ name: `schema ${redactLocationSecrets(root)} of API ${name}`, location }]
      : [];
  });
  const outputs = new Map<string, URL>();
  for (const api of apis) {
    const output = isSettingsMap(api.settings) ? api.settings[OUTPUT_SETTING] : undefined;
    const location = typeof output === "string" ? parseLocationUrl(output, configRoot) : undefined;
    if (location) {
      outputs.set(api.name, location);
    }
  }
  const schemas = [...roots, ...redoclyConfigFiles(run, redocly)];
  return { configRoot, files: { schemas, outputs } satisfies ConfigFiles };
}

/** What `task` gives for each item, run one after another: the next starts when one settles. */
async function settledInTurn<T, R>(
  items: readonly T[],
  task: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  for (const item of items) {
    try {
      results.push({ status: "fulfilled", value: await task(item) });
    } catch (reason) {
      results.push({ status: "rejected", reason });
    }
  }
  return results;
}

/**
 * Generate every API of the config, one after another in the order of the config, then write
 * them. One at a time, so a run takes the memory of its largest API, not the sum of all of them,
 * and the work of one API cannot hold up the fetches of another until their timeout ends them.
 * Nothing is written until every API is read and every output is claimed, so no output can
 * replace a file that another API still reads; an output that is a file any API read (a `$ref`'d
 * schema) fails with `CLI_OUTPUT_IS_INPUT`. Every API is generated or checked even when another
 * fails, so `--check` reports a stale output wherever it is; the failures are returned in the
 * order of the config.
 */
export async function generateRedoclyApis(run: CliRun, redocly: RedoclyConfig): Promise<unknown[]> {
  const apis = redoclyApisOf(redocly);
  const { configRoot, files } = configFilesOf(run, redocly, apis);
  const apiRun = { redocly, files, refLimits: refLimitOptions(run) };
  const results = await settledInTurn(apis, (api) =>
    generateApi(run, apiRun, apiTarget(api, configRoot)),
  );
  const generated = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  const readFiles = generated.flatMap(({ name, types }) => filesReadBy(run, types, `API ${name}`));
  const writeFailures = writeGeneratedApis(run, generated, readFiles);
  return results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : (writeFailures.get(result.value.name) ?? []),
  );
}
