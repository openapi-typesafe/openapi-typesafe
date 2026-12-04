import type { DocumentPath, DocumentString } from "./config-documents.js";
import type { FileVariables } from "./file-variables.js";
import { withInputDefaults } from "./input-defaults.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import { shellVariables } from "./shell-variables.js";
import { type JobMatrix, withMatrixValues } from "./workflow-matrix.js";
import { type EnvironmentEntry, isInScope } from "./yaml-environment-entries.js";
import { readReferences, type VariableReferences } from "./yaml-environments.js";

/**
 * The variables of a YAML file as its commands use them (yaml-environment-entries.ts): `$GEN`
 * runs the generator when a map sets `GEN` to it. The maps that reach a command are read as one,
 * by name: those of the file and of a job a map names, and those of the list items (steps,
 * jobs, stages) that the command is in.
 */

/** What the variables of a file are read from. */
export interface VariableSources {
  readonly entries: ReadonlyMap<DocumentString, EnvironmentEntry>;
  /** The values of the file's parameters by name (input-defaults.ts). */
  readonly inputs: ReadonlyMap<string, string>;
  readonly references: VariableReferences;
  /** The matrix of the job each value is in (workflow-matrix.ts). */
  readonly matrices: (path: DocumentPath) => JobMatrix;
}

/** A variable map's value, with where it is set. */
interface ScopedDefinition {
  readonly entry: EnvironmentEntry;
  readonly name: string;
  readonly value: string;
}

/** The variables that reach each value of a file. */
export function scopedVariables({
  entries,
  inputs,
  references,
  matrices,
}: VariableSources): (value: DocumentString) => FileVariables {
  const definitions = [...entries].map(([value, entry]): ScopedDefinition => {
    const shell = readReferences(value.value.slice(entry.head), references);
    return { entry, name: entry.name, value: shell };
  });
  return (value) => {
    const reaching = definitions.filter(({ entry }) => isInScope(value.path, entry));
    const variables = withInputDefaults(shellVariables(reaching, PARSED_COMMAND_READER), inputs);
    return withMatrixValues(variables, matrices(value.path));
  };
}
