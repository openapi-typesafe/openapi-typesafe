import {
  type CommandMigration,
  type Locate,
  type ShellTextFindings,
  textFindings,
} from "./command-migration.js";
import { type CommandPathPattern, isCommandPath } from "./command-paths.js";
import { healthCheckTests } from "./compose-healthchecks.js";
import {
  type DocumentPlace,
  type DocumentString,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
  ownerKeyOf,
} from "./config-documents.js";
import type { FileVariables } from "./file-variables.js";
import { NO_VARIABLES } from "./file-variables.js";
import { unreadReferenceSteps } from "./gitlab-references.js";
import { inputValues } from "./input-defaults.js";
import type { ValuePriors } from "./job-shells.js";
import { matrixVariables } from "./matrix-holes.js";
import type { Change } from "./migration-findings.js";
import { PACKAGE_RENAMES } from "./package-names.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import { otherShellFindings } from "./step-shells.js";
import { applyTextEdits, type TextEdit } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";
import { commandShells, type WindowsShellOf } from "./windows-shells.js";
import { type WorkflowDirectories, workflowDirectories } from "./workflow-directories.js";
import { dataStringFindings } from "./yaml-data-strings.js";
import { containerCommands, isContainerListItem } from "./yaml-entrypoints.js";
import {
  type EnvironmentEntry,
  environmentEntries,
  environmentItemSteps,
  isEnvironmentItemValue as isItemValue,
} from "./yaml-environment-entries.js";
import {
  DEFAULT_YAML_FILE,
  type VariableReferences,
  type YamlCommandFile,
} from "./yaml-environments.js";
import { parameterDefaults } from "./yaml-parameters.js";
import { scopedVariables, type VariableSources } from "./yaml-scoped-variables.js";
import { holeVariables, toolCharacters, yamlScript } from "./yaml-scripts.js";

/**
 * YAML files are migrated only where they hold commands or package names, so the text of other
 * values (an OpenAPI `description`, a label) stays as written even when it names a package.
 */

/** Keys of a Dependabot config whose values are package names (`ignore`, `allow`, `groups`). */
export const DEPENDABOT_NAME_KEYS: ReadonlySet<string> = new Set([
  "dependency-name",
  "patterns",
  "exclude-patterns",
]);

/**
 * Each place of the text once: a YAML alias gives the strings of its anchor again, at its own
 * path (`script: [*scripts]`), and the first path that reads a place as shell text reads it.
 */
function oncePerPlace(strings: readonly DocumentString[]): DocumentString[] {
  const starts = new Set<number>();
  return strings.filter((string) => {
    const isFirst = !starts.has(string.start);
    starts.add(string.start);
    return isFirst;
  });
}

/** The values that belong to one of `keys`, also as items of a list. */
const valuesOf = (
  strings: readonly DocumentString[],
  keys: ReadonlySet<string>,
): DocumentString[] => oncePerPlace(strings.filter((string) => keys.has(ownerKeyOf(string) ?? "")));

/** What the earlier values of each command value's shell leave at its start. */
function jobPriors(
  values: readonly DocumentValue[],
  { jobShells }: YamlFileReading,
  { text, references }: Omit<ValueContext, "locate">,
): ValuePriors {
  const shellTextOf = (value: DocumentString) => {
    const { script } = yamlScript(text, value, references);
    return { text: script.text, holes: script.holes.map((hole) => hole.span) };
  };
  return jobShells?.priorsOf(values, shellTextOf) ?? NO_PRIORS;
}

const NO_PRIORS: ValuePriors = new Map();

/** What the values of one file are read with. */
interface ValueContext {
  readonly text: string;
  readonly locate: Locate;
  readonly variables?: FileVariables;
  readonly references?: VariableReferences;
}

/**
 * A value that holds shell text, as the embedded scripts that the policy reads: the value, and
 * the string literals of its expressions.
 */
function valueReads(value: DocumentString, context: ValueContext): EmbeddedRead[] {
  const { script, literals } = yamlScript(context.text, value, context.references);
  const variables = holeVariables(context.variables ?? NO_VARIABLES, context.references);
  return [script, ...literals].map((read) => ({ script: read, variables }));
}

/** The findings of values read as shell text, each with its own context. */
const valueFindings = (
  text: string,
  values: readonly DocumentString[],
  contextOf: (value: DocumentString) => ValueContext,
): ShellTextFindings =>
  textFindings(
    values.flatMap((value) => {
      const context = contextOf(value);
      return embeddedFindings(context.text, valueReads(value, context), context.locate);
    }),
    text,
  );

/**
 * The file system of a CI value: the commands of the items of one list (the steps of a job, the
 * lines of a `script`) run in order in the file system of what holds the list, so a file that
 * one writes is there for the later ones. A value in no list has its own.
 */
function fileSystemOf({ listHolder }: DocumentPlace): { fileSystem?: DocumentPlace } {
  return listHolder === undefined ? {} : { fileSystem: listHolder };
}

/**
 * Where the shell values of a file are, whether cmd.exe or PowerShell runs each, and what the
 * earlier values of its shell leave at the start of each (job-shells.ts).
 */
interface SharedPlace extends Omit<ValueContext, "variables"> {
  readonly isWindowsShell: WindowsShellOf;
  readonly priors: ValuePriors;
}

/** The findings of the shell values of a file, those of one file system read in order. */
function sharedValueFindings(
  values: readonly DocumentString[],
  contextOf: (value: DocumentString) => ValueContext,
  { text, locate, isWindowsShell, priors }: SharedPlace,
  directories: WorkflowDirectories,
): ShellTextFindings {
  const reads = values.flatMap((value) => {
    const directory = directories.of(value);
    const place = directory === undefined ? {} : { workingDirectory: directory };
    const shell = isWindowsShell(value) ? { isWindowsShell: true } : {};
    const prior = priors.get(value.start);
    return valueReads(value, contextOf(value)).map((read, index) => ({
      ...read,
      // Only the value runs in the job's shell; the literals of its expressions are texts apart.
      ...(prior === undefined || index > 0 ? {} : { prior }),
      ...fileSystemOf(value.place),
      ...place,
      ...shell,
    }));
  });
  return textFindings(
    embeddedFindings(text, reads, locate, { paths: directories.paths, copies: [] }),
    text,
  );
}

export function appliedFindings(
  text: string,
  found: readonly ShellTextFindings[],
): CommandMigration {
  return {
    text: applyTextEdits(
      text,
      found.flatMap((findings) => findings.edits),
    ),
    changes: found.flatMap((findings) => findings.changes),
    manualSteps: found.flatMap((findings) => findings.manualSteps),
  };
}

/** How the values of a container's command are read: their characters and their variables. */
const containerTexts = (
  text: string,
  references: Parameters<typeof toolCharacters>[2],
  variablesAt: (value: DocumentString) => FileVariables,
) => ({
  characters: (value: DocumentString) => toolCharacters(text, value, references),
  variablesAt: (value: DocumentString) => holeVariables(variablesAt(value), references),
});

/**
 * How a YAML file is read: its kind, and the variables that the other YAML files of the project
 * set to the generator, which reach the files they include (a Taskfile include, an Azure
 * template), so a reference to one there (`{{.GEN}}`, `$(gen)`) is read as `$GEN`.
 */
export interface YamlFileReading extends YamlCommandFile {
  readonly outsideVariables?: ReadonlySet<string>;
  /** The Compose services whose entrypoint or command another file of the folder sets. */
  readonly outsideServices?: ReadonlySet<string>;
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** The variables that reach each value: its maps, the parameter defaults, the job's matrix. */
const variablesOf = (
  values: readonly DocumentValue[],
  reading: YamlFileReading,
  sources: Omit<VariableSources, "withMatrix">,
) => scopedVariables({ ...sources, withMatrix: matrixVariables(values, reading.jobMatrix) });

/** The values the file runs as commands: those of its command keys, and Compose health checks. */
const commandValuesOf = (
  strings: readonly DocumentString[],
  reading: YamlFileReading,
): DocumentString[] => [
  ...valuesOf(strings, reading.commandKeys),
  ...(reading.hasServices === true ? healthCheckTests(strings).shellValues : []),
];

/** How the commands of a file name its variables: those its maps set, and those from outside. */
function variableReferences(
  entries: ReadonlyMap<DocumentString, EnvironmentEntry>,
  { environment, parameters, outsideVariables = NO_NAMES }: YamlFileReading,
): VariableReferences {
  const names = new Set([...[...entries.values()].map((entry) => entry.name), ...outsideVariables]);
  return { environment, names, parameters };
}

/** The steps of a file that no shell text gives: Kubernetes `env` items, unread references. */
const placeSteps = (
  values: readonly DocumentValue[],
  entries: ReadonlyMap<DocumentString, EnvironmentEntry>,
  place: Parameters<typeof unreadReferenceSteps>[1],
): ShellTextFindings => ({
  edits: [],
  changes: [],
  manualSteps: [
    ...environmentItemSteps(values.filter(isDocumentString), entries, place.locate),
    ...unreadReferenceSteps(values, place),
  ],
});

/**
 * Migrate the commands of a YAML file (CI workflows, Compose files, hook configs). Edits replace
 * words only, never the blanks between them, so they apply to the value as written even where a
 * folded scalar was read with spaces for its line breaks.
 */
export function migrateYamlCommands(
  text: string,
  file: string,
  documentValues: readonly DocumentValue[],
  reading: YamlFileReading = DEFAULT_YAML_FILE,
): CommandMigration {
  const strings = documentValues.filter(isDocumentString);
  const lineOf = lineLocator(text);
  const locate = (offset: number): string => `${file}:${lineOf(offset)}`;
  const { shellOf, isWindowsShell } = commandShells(strings);
  const values = commandValuesOf(strings, reading).filter((value) => shellOf(value) === undefined);
  const entries = environmentEntries(strings, reading.environment);
  const defaults = parameterDefaults(strings, reading.parameters);
  const references = variableReferences(entries, reading);
  const inputs = inputValues(defaults);
  const links = documentValues.filter(isAliasUse);
  const variablesAt = variablesOf(documentValues, reading, { entries, links, inputs, references });
  const texts = containerTexts(text, references, variablesAt);
  const containers = containerCommands({ text, texts, locate }, documentValues, reading);
  const isOwnCommand = (value: DocumentString): boolean =>
    !isContainerListItem(value) && !containers.commandStrings.has(value.start);
  const commandValues = new Set(values.filter(isOwnCommand));
  const isShellText = (value: DocumentString): boolean =>
    [commandValues, entries, defaults].some((found) => found.has(value));
  const shellValues = oncePerPlace(strings.filter(isShellText));
  const priors = jobPriors(documentValues, reading, { text, references });
  const place = { text, locate, references, isWindowsShell, priors };
  const contextOf = (value: DocumentString) => ({ ...place, variables: variablesAt(value) });
  const isRead = (value: DocumentString) => isShellText(value) || isItemValue(value, entries);
  return appliedFindings(text, [
    sharedValueFindings(shellValues, contextOf, place, workflowDirectories(strings)),
    dataStringFindings(strings, reading, isRead, place),
    ...containers.findings,
    otherShellFindings(valuesOf(strings, reading.commandKeys), shellOf, { text, locate }),
    placeSteps(documentValues, entries, { text, commandKeys: reading.commandKeys, locate }),
  ]);
}

/**
 * Migrate the commands of a YAML config at the paths of `patterns` (domain/command-paths.ts): a
 * pnpm `package.yaml`, a lint-staged config. Each finding names its place (`scripts.gen`).
 */
export function migrateYamlPathCommands(
  text: string,
  strings: readonly DocumentString[],
  patterns: readonly CommandPathPattern[],
): CommandMigration {
  const commands = strings.filter((string) => isCommandPath(string.path, patterns));
  return appliedFindings(text, [
    valueFindings(text, commands, (command) => ({ text, locate: () => command.path.join(".") })),
  ]);
}

/** Rename the original packages that a Dependabot config ignores, allows or groups. */
export function migrateDependabotConfig(
  text: string,
  file: string,
  strings: readonly DocumentString[],
): CommandMigration {
  const changes: Change[] = [];
  const edits: TextEdit[] = [];
  const lineOf = lineLocator(text);
  for (const value of valuesOf(strings, DEPENDABOT_NAME_KEYS)) {
    const from = value.value;
    const to = PACKAGE_RENAMES.get(from);
    if (to !== undefined) {
      const { start, end } = value.content;
      const location = `${file}:${lineOf(start)}`;
      changes.push({ kind: "package-name-renamed", location, from, to });
      edits.push({ start, end, text: to });
    }
  }
  return { text: applyTextEdits(text, edits), changes, manualSteps: [] };
}
