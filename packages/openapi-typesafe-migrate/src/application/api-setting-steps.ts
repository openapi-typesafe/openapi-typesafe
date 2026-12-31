import type { ApiSettingsStep } from "../domain/api-settings-step.js";
import {
  aliasTargets,
  isMap,
  mapsAt,
  type TreeMap,
  type TreeNode,
  textEntries,
  valuesAt,
} from "../domain/config-tree.js";
import { API_SETTINGS } from "../domain/generator-options.js";
import type { Change, ManualStep } from "../domain/migration-findings.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { lineLocator } from "../domain/text-lines.js";
import type { DocumentReaders } from "./ports.js";
import { stepAnswers } from "./step-answers.js";

/**
 * The settings of the APIs in a Redocly config that start to apply. openapi-typescript 7 read
 * only `output` from the `x-openapi-ts` of an API and ignored the others without a word, so
 * `enum: true` there changes the types once openapi-typesafe reads the file. The config names no
 * old package, so it gets its step only where the project moves its generator. It is told by what
 * it holds (`apis.<name>.x-openapi-ts`), since `--redocly` may give it any name.
 */

const YAML_FILE_RE = /\.ya?ml$/i;
const APIS_KEY = "apis";
/** The key of an API's settings; a text without it has no such step. */
export const API_SETTINGS_KEY = "x-openapi-ts";

/** The part of a planned file's report that tells whether it ran the old generator. */
interface PlannedFindings {
  readonly changes: readonly Change[];
  readonly manualSteps: readonly ManualStep[];
}

const isGeneratorChange = (change: Change): boolean =>
  change.kind === "command-renamed" ||
  (change.kind === "dependency-renamed" && change.from === GENERATOR_COMMAND);

/** Whether the plan moves the generator in a file: it renames it there, or says what to rename. */
export const movesGenerator = ({ changes, manualSteps }: PlannedFindings): boolean =>
  changes.some(isGeneratorChange) ||
  manualSteps.some((step) => stepAnswers(step).names.includes(GENERATOR_COMMAND));

/** The maps of the APIs' settings in a document, also those that an alias names. */
function settingMaps(document: TreeMap): TreeMap[] {
  const targetOf = aliasTargets(document);
  const used = (node: TreeNode): TreeNode | undefined =>
    node.kind === "other" ? targetOf(node) : node;
  return mapsAt(document, APIS_KEY)
    .flatMap(textEntries)
    .map(({ value }) => used(value))
    .filter(isMap)
    .flatMap((api) => valuesAt(api, API_SETTINGS_KEY))
    .map(used)
    .filter(isMap);
}

/** The step at the settings of a Redocly config that start to apply, or none (above). */
export function apiSettingSteps(
  file: { readonly path: string; readonly text: string },
  readers: DocumentReaders,
): ApiSettingsStep[] {
  if (!YAML_FILE_RE.test(file.path) || !file.text.includes(API_SETTINGS_KEY)) {
    return [];
  }
  const read = readers.yaml.read(file.text);
  const documents = read.kind === "read" ? read.documents.filter(isMap) : [];
  const keys = documents
    .flatMap(settingMaps)
    .flatMap(textEntries)
    .map(({ key }) => key)
    .filter(({ value }) => API_SETTINGS.has(value))
    .sort((one, other) => one.start - other.start);
  const lineAt = lineLocator(file.text);
  const [first, ...more] = [...new Set(keys.map(({ start }) => lineAt(start)))];
  return first === undefined
    ? []
    : [
        {
          kind: "api-settings-apply",
          location: `${file.path}:${first}`,
          settings: [...new Set(keys.map(({ value }) => value))],
          ...(more.length === 0 ? {} : { alsoLines: more }),
        },
      ];
}
