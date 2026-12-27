import {
  type DocumentString,
  type DocumentValue,
  isDocumentString,
  ownerKeyOf,
} from "./config-documents.js";
import type { CallerScript } from "./shell-policy/function-callers.js";
import { sourcedCandidates, sourcedPathWords } from "./shell-policy/source-paths.js";
import { commandShells } from "./windows-shells.js";
import { holeVariables, yamlScript } from "./yaml-scripts.js";
import { type ShellSources, valueShells } from "./yaml-value-shells.js";
import { type ValueVariablesReading, valueVariables } from "./yaml-value-variables.js";

/**
 * The commands of a YAML file (CI steps, job scripts) that may call the functions of a sourced
 * file (`. ./lib.sh && gen` in a step), as caller scripts (function-callers.ts): each with the
 * variables that reach it (a step's `env`, the job's) and what its shell starts with. The file
 * is a caller the tool reads only where every value that names the sourced file is such a
 * command, which a shell the tool reads runs.
 */

/** How the YAML file of the callers is read. */
export interface YamlCallerReading extends ValueVariablesReading, ShellSources {}

/** A caller command of a YAML file, without its site, which the front-end gives. */
export type YamlCaller = Omit<CallerScript, "site">;

/** The strings of a YAML file, and whether one is a command that a POSIX shell runs. */
function shellCommands(values: readonly DocumentValue[], reading: YamlCallerReading) {
  const strings = values.filter(isDocumentString);
  const { shellOf } = commandShells(strings);
  const isCommand = (value: DocumentString) =>
    reading.commandKeys.has(ownerKeyOf(value) ?? "") && shellOf(value) === undefined;
  return { strings, isCommand };
}

/** The project files that the commands of a YAML file source, from the project's root. */
export function yamlSourcedPaths(
  values: readonly DocumentValue[],
  reading: YamlCallerReading,
): string[] {
  const { strings, isCommand } = shellCommands(values, reading);
  return strings
    .filter(isCommand)
    .flatMap((value) => sourcedPathWords(value.value))
    .flatMap((word) => sourcedCandidates(word, { folders: ROOT_FOLDERS }) ?? []);
}

const ROOT_FOLDERS: readonly string[] = [""];

/**
 * The commands of a YAML file whose text names `segment` (a sourced file's last path segment),
 * or undefined where a value that names it is no command the tool reads as shell text.
 */
export function yamlCallers(
  text: string,
  values: readonly DocumentValue[],
  reading: YamlCallerReading,
  segment: string,
): YamlCaller[] | undefined {
  const { strings, isCommand } = shellCommands(values, reading);
  const naming = strings.filter((value) => value.value.includes(segment));
  if (!naming.every(isCommand)) {
    return undefined;
  }
  const { references, variablesAt } = valueVariables(values, reading);
  const { priors } = valueShells(values, reading, { text, references });
  const callers: YamlCaller[] = [];
  for (const value of naming) {
    const { script } = yamlScript(text, value, references);
    if (script.holes.length > 0) {
      // Text the run fills may call a function the tool does not see.
      return undefined;
    }
    const variables = holeVariables(variablesAt(value), references);
    const prior = priors.get(value.start);
    callers.push(
      prior === undefined
        ? { text: script.text, variables }
        : { text: script.text, variables, prior },
    );
  }
  return callers;
}

/** The strings of a YAML file, and those that are commands a POSIX shell runs. */
export function yamlCommandStrings(
  values: readonly DocumentValue[],
  reading: YamlCallerReading,
): { strings: DocumentString[]; commands: DocumentString[] } {
  const { strings, isCommand } = shellCommands(values, reading);
  return { strings, commands: strings.filter(isCommand) };
}
