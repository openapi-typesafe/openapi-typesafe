import {
  type DocumentString,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
} from "./config-documents.js";
import type { FileVariables } from "./file-variables.js";
import { inputValues } from "./input-defaults.js";
import { matrixVariables } from "./matrix-holes.js";
import { type EnvironmentEntry, environmentEntries } from "./yaml-environment-entries.js";
import type { VariableReferences, YamlCommandFile } from "./yaml-environments.js";
import { parameterDefaults } from "./yaml-parameters.js";
import { scopedVariables } from "./yaml-scoped-variables.js";

/**
 * The variables of the values of a YAML file: those its maps set (`env`, `variables`), its
 * parameters' defaults, the matrix of each job, and the names other files set for it.
 */

/** How a YAML file of a kind is read, with the names that other files set for it. */
export interface ValueVariablesReading extends YamlCommandFile {
  readonly outsideVariables?: ReadonlySet<string>;
}

/** The variables of a file's values, and the values that set them. */
export interface ValueVariables {
  readonly entries: ReadonlyMap<DocumentString, EnvironmentEntry>;
  readonly defaults: ReadonlyMap<DocumentString, string>;
  readonly references: VariableReferences;
  readonly variablesAt: (value: DocumentString) => FileVariables;
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** How the commands of a file name its variables: those its maps set, and those from outside. */
function variableReferences(
  entries: ReadonlyMap<DocumentString, EnvironmentEntry>,
  { environment, parameters, outsideVariables = NO_NAMES }: ValueVariablesReading,
): VariableReferences {
  const names = new Set([...[...entries.values()].map((entry) => entry.name), ...outsideVariables]);
  return { environment, names, parameters };
}

/** The variables that reach each value: its maps, the parameter defaults, the job's matrix. */
export function valueVariables(
  values: readonly DocumentValue[],
  reading: ValueVariablesReading,
): ValueVariables {
  const strings = values.filter(isDocumentString);
  const entries = environmentEntries(strings, reading.environment);
  const defaults = parameterDefaults(strings, reading.parameters);
  const references = variableReferences(entries, reading);
  const inputs = inputValues(defaults);
  const links = values.filter(isAliasUse);
  const withMatrix = matrixVariables(values, reading.jobMatrix);
  const inheritance = reading.variableInheritance?.(values);
  const variablesAt = scopedVariables({
    ...{ entries, links, inputs, references, withMatrix },
    ...(inheritance === undefined ? {} : { inheritance }),
  });
  return { entries, defaults, references, variablesAt };
}
