import {
  type CommandMigration,
  type Locate,
  type ShellTextFindings,
  textFindings,
} from "./command-migration.js";
import { type CommandPathPattern, isCommandPath } from "./command-paths.js";
import { healthCheckTests } from "./compose-healthchecks.js";
import { composeImageFindings } from "./compose-image-arguments.js";
import { ComposeInterpolation, isWholeReference } from "./compose-interpolation.js";
import {
  type DocumentPlace,
  type DocumentString,
  type DocumentValue,
  isDocumentString,
  ownerKeyOf,
} from "./config-documents.js";
import { type HeldValue, withHeldValues } from "./exported-values.js";
import type { FileVariables } from "./file-variables.js";
import { NO_VARIABLES } from "./file-variables.js";
import { unreadReferenceSteps } from "./gitlab-references.js";
import type { ValuePriors } from "./job-shells.js";
import type { Change } from "./migration-findings.js";
import { PACKAGE_RENAMES } from "./package-names.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import { heldProgramBlocks, type PlacedShell } from "./shell-policy/held-program-blocks.js";
import { otherShellFindings } from "./step-shells.js";
import { applyTextEdits, type TextEdit } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";
import { commandShells, type WindowsShellOf } from "./windows-shells.js";
import { type WorkflowDirectories, workflowDirectories } from "./workflow-directories.js";
import { dataStringFindings } from "./yaml-data-strings.js";
import { containerCommands } from "./yaml-entrypoints.js";
import {
  type EnvironmentEntry,
  environmentItemSteps,
  isEnvironmentItemValue as isItemValue,
} from "./yaml-environment-entries.js";
import { DEFAULT_YAML_FILE, type VariableReferences } from "./yaml-environments.js";
import { execListSteps, ownCommandValues } from "./yaml-exec-lists.js";
import { holeVariables, toolCharacters, yamlScript } from "./yaml-scripts.js";
import { type ShellSources, type ValueShells, valueShells } from "./yaml-value-shells.js";
import { type ValueVariablesReading, valueVariables } from "./yaml-value-variables.js";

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

/** What the values of one file are read with. */
interface ValueContext {
  readonly text: string;
  readonly locate: Locate;
  readonly variables?: FileVariables;
  readonly references?: VariableReferences;
  /** The variables the file's tool fills its references with (a Compose `$FLAGS`). */
  readonly filled?: FileVariables | undefined;
  /** The variables that values set (`env: GEN: …`): each runs where its variable is used. */
  readonly entries?: ReadonlyMap<DocumentString, EnvironmentEntry>;
}

/**
 * A value that holds shell text, as the embedded scripts that the policy reads: the value, and
 * the string literals of its expressions.
 */
function valueReads(value: DocumentString, context: ValueContext): EmbeddedRead[] {
  const { script, literals } = yamlScript(context.text, value, context.references);
  const variables = holeVariables(context.variables ?? NO_VARIABLES, context.references);
  const holds = context.entries?.get(value)?.name;
  const { filled } = context;
  return [
    { script, variables, holds, filled },
    ...literals.map((read) => ({ script: read, variables, filled })),
  ];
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
  readonly shells: ValueShells;
  readonly held?: readonly HeldValue[] | undefined;
}

/** The findings of the shell values of a file, those of one file system read in order. */
function sharedValueFindings(
  values: readonly DocumentString[],
  contextOf: (value: DocumentString) => ValueContext,
  { text, locate, isWindowsShell, shells, held }: SharedPlace,
  directories: WorkflowDirectories,
): ShellTextFindings {
  const reads = values.flatMap((value) => {
    const directory = directories.of(value);
    const place = directory === undefined ? {} : { workingDirectory: directory };
    const shell = isWindowsShell(value) ? { isWindowsShell: true } : {};
    const prior = shells.priors.get(value.start);
    return valueReads(value, contextOf(value)).map((read, index) => ({
      ...read,
      programs: shells.programs,
      sourced: shells.sourced,
      // Only the value runs in the job's shell; the literals of its expressions are texts apart.
      ...(prior === undefined || index > 0 ? {} : { prior }),
      ...fileSystemOf(value.place),
      ...place,
      ...shell,
    }));
  });
  const found = embeddedFindings(text, reads, locate, { paths: directories.paths, copies: [] });
  const blocks = heldProgramBlocks(found, text, locate, { shells: writtenShells(values, text) });
  return textFindings(withHeldValues(blocks, text, held), text);
}

/** The values written as they read (no escape), as shells placed in the file. */
const writtenShells = (values: readonly DocumentString[], text: string): PlacedShell[] =>
  values
    .filter(({ isEscaped }) => !isEscaped)
    .map(({ content }) => ({
      text: text.slice(content.start, content.end),
      fileOffset: (offset: number) => content.start + offset,
    }));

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
  starts: ContainerStarts,
) => ({
  characters: (value: DocumentString) => toolCharacters(text, value, references),
  variablesAt: (value: DocumentString) => holeVariables(variablesAt(value), references),
  priorAt: (values: readonly DocumentString[]) => {
    const start = starts.priors.get(values[0]?.start ?? -1);
    const texts = values.map((value) => value.value);
    return starts.interpolation === undefined ? start : starts.interpolation.startOf(start, texts);
  },
  isFilled: (value: DocumentString) =>
    starts.interpolation !== undefined && isWholeReference(value.value),
});

/** What a container's shell starts with: its file's priors, and what Compose fills. */
interface ContainerStarts {
  readonly priors: ValuePriors;
  readonly interpolation: ComposeInterpolation | undefined;
}

/**
 * How a YAML file is read: its kind, and the variables that the other YAML files of the project
 * set to the generator, which reach the files they include (a Taskfile include, an Azure
 * template), so a reference to one there (`{{.GEN}}`, `$(gen)`) is read as `$GEN`.
 */
export interface YamlFileReading extends ValueVariablesReading, ShellSources {
  /** The Compose services whose entrypoint or command another file of the folder sets. */
  readonly outsideServices?: ReadonlySet<string>;
  /** The exported values that a reader in another file holds (exported-value-readers.ts). */
  readonly held?: readonly HeldValue[] | undefined;
}

/** The values the file runs as commands: those of its command keys, and Compose health checks. */
const commandValuesOf = (
  strings: readonly DocumentString[],
  reading: YamlFileReading,
): DocumentString[] => [
  ...valuesOf(strings, reading.commandKeys),
  ...(reading.hasServices === true ? healthCheckTests(strings).shellValues : []),
];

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
  const { entries, defaults, references, variablesAt } = valueVariables(documentValues, reading);
  const shells = valueShells(documentValues, reading, { text, references });
  const interpolation = reading.hasServices
    ? new ComposeInterpolation(reading.envFiles)
    : undefined;
  const texts = containerTexts(text, references, variablesAt, { ...shells, interpolation });
  const containers = containerCommands({ text, texts, locate }, documentValues, reading);
  const { commandValues, execItems } = ownCommandValues(values, containers.commandStrings);
  const isShellText = (value: DocumentString): boolean =>
    [commandValues, entries, defaults].some((found) => found.has(value));
  const shellValues = oncePerPlace(strings.filter(isShellText));
  const filled = interpolation?.variables();
  const place = { text, locate, references, isWindowsShell, shells, entries, filled };
  const shared = { ...place, held: reading.held };
  const contextOf = (value: DocumentString) => ({ ...place, variables: variablesAt(value) });
  const isRead = (value: DocumentString) => isShellText(value) || isItemValue(value, entries);
  return appliedFindings(text, [
    sharedValueFindings(shellValues, contextOf, shared, workflowDirectories(strings)),
    dataStringFindings(strings, reading, isRead, { ...shared, file }),
    ...containers.findings,
    textFindings(execListSteps(execItems, locate), text),
    otherShellFindings(valuesOf(strings, reading.commandKeys), shellOf, { text, locate }),
    placeSteps(documentValues, entries, { text, commandKeys: reading.commandKeys, locate }),
    textFindings(composeImageFindings(documentValues, locate, reading), text),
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
