import type { CatalogPlan } from "../domain/catalog-plan.js";
import {
  type DocumentRead,
  type DocumentString,
  type DocumentValue,
  documentStrings,
  unreadableConfig,
  unreadableStep,
} from "../domain/config-documents.js";
import type { ManifestDeclarations } from "../domain/declared-packages.js";
import type { HeldValue } from "../domain/exported-values.js";
import type { MakefileMigrator } from "../domain/makefile-migration.js";
import {
  type Change,
  type FileMigration,
  type ManualStep,
  unchanged,
} from "../domain/migration-findings.js";
import { mayNameGenerator } from "../domain/package-names.js";
import type { SuccessorAliases } from "../domain/successor-aliases.js";
import { mayRunFile } from "../domain/text-run-files.js";
import type { CallerFlags } from "../domain/variable-flag-steps.js";
import { yamlDocumentValues } from "../domain/yaml-alias-classes.js";
import type { YamlCommandFile } from "../domain/yaml-environments.js";
import { usesVariable } from "../domain/yaml-generator-variables.js";
import type { ApiDescriptionParts } from "./api-description-parts.js";
import type { CallbackRewriter, DocumentReaders, SourceStringScanner } from "./ports.js";
import { isCiConfigFile } from "./project-file-names.js";
import type { ProjectSourcedScripts } from "./sourced-scripts.js";
import type { YamlReach } from "./yaml-file-reach.js";

/**
 * The parts that file migrations are built from: the context they get, configs read once and
 * migrated in steps, and the gate that leaves a file naming no old package unread.
 */

/** What a migration of one kind of file needs besides the text. */
export interface MigrationContext {
  readonly version: string;
  /** What the catalogs keep under the old names, from every manifest and catalog file. */
  readonly catalogs: CatalogPlan;
  /** What every manifest of the project declares, for the imports of a source file. */
  readonly manifests: readonly ManifestDeclarations[];
  /** The files whose overrides alias original packages to their successors. */
  readonly aliases: readonly SuccessorAliases[];
  /** The files that the API descriptions reach by `$ref`: data, not commands. */
  readonly apiDescriptionParts: ApiDescriptionParts;
  /** What the YAML files give the others: the kinds of included files, generator variables. */
  readonly yamlReach: YamlReach;
  /** The migration of the project's Makefiles, read with the files they include. */
  readonly makefiles: MakefileMigrator;
  /** The files linked to a file that names an old package, read whatever they name. */
  readonly linkedFiles: ReadonlySet<string>;
  /** The files that the shell scripts source, read where they source them. */
  readonly sourcedScripts: ProjectSourcedScripts;
  /** The Dockerfiles and justfiles that keep their old names for a caller's old flags. */
  readonly keptBodies: ReadonlyMap<string, CallerFlags>;
  /** The exported values that a reader in another file holds, by file. */
  readonly heldValues: ReadonlyMap<string, readonly HeldValue[]>;
  readonly rewriter: CallbackRewriter;
  readonly scanner: SourceStringScanner;
  readonly readers: DocumentReaders;
}

/** One kind of file the migration knows, and how to migrate it. */
export interface FileKind {
  readonly matches: (path: string) => boolean;
  readonly migrate: (text: string, path: string, context: MigrationContext) => FileMigration;
}

/** A migration with more manual steps appended. */
export const withSteps = (
  migration: FileMigration,
  steps: readonly ManualStep[],
): FileMigration => ({
  ...migration,
  manualSteps: [...migration.manualSteps, ...steps],
});

/** Two migrations of the same text, one after the other, with their findings joined. */
export function chain(first: FileMigration, next: (text: string) => FileMigration): FileMigration {
  const second = next(first.text);
  const changes: Change[] = [...first.changes, ...second.changes];
  const manualSteps: ManualStep[] = [...first.manualSteps, ...second.manualSteps];
  return { text: second.text, changes, manualSteps };
}

/** One migration of a config, given its text and that text read. */
export type ConfigStep = (text: string, read: DocumentRead) => FileMigration;

/**
 * The steps one after the other, each on the text the step before it left. A config that cannot
 * be read is reported once, and no step runs.
 */
function migrateConfig(
  text: string,
  read: (text: string) => DocumentRead,
  steps: readonly ConfigStep[],
): FileMigration {
  const first = read(text);
  if (first.kind === "unreadable") {
    return unreadableConfig(text, first.offset);
  }
  return steps.reduce(
    (done, step) =>
      chain(done, (current) => step(current, current === text ? first : read(current))),
    unchanged(text),
  );
}

/** A step that reads the string values of the config, with their key paths. */
export const stringsStep =
  (migrate: (text: string, strings: readonly DocumentString[]) => FileMigration): ConfigStep =>
  (text, read) =>
    read.kind === "unreadable"
      ? unreadableConfig(text, read.offset)
      : migrate(text, documentStrings(read.documents));

/**
 * A step that reads the string and empty values of a YAML file of `kind` where they are used: an
 * alias or a reference gives its node's values again once per use class of the file's readers.
 */
export const usedValuesStep =
  (
    kind: YamlCommandFile,
    migrate: (text: string, values: readonly DocumentValue[]) => FileMigration,
  ): ConfigStep =>
  (text, read) =>
    read.kind === "unreadable"
      ? unreadableConfig(text, read.offset)
      : migrate(text, yamlDocumentValues(read.documents, kind));

/** A JSON config migrated by `steps`, which also get its path. */
export const jsonConfig =
  (
    steps: (context: MigrationContext, path: string) => readonly ConfigStep[],
  ): FileKind["migrate"] =>
  (text, path, context) =>
    migrateConfig(text, (current) => context.readers.json.read(current), steps(context, path));

/** A YAML config migrated by `steps`, which also get its path. */
export const yamlConfig =
  (
    steps: (context: MigrationContext, path: string) => readonly ConfigStep[],
  ): FileKind["migrate"] =>
  (text, path, context) =>
    migrateConfig(text, (current) => context.readers.yaml.read(current), steps(context, path));

/**
 * A migration that leaves a text naming no original package as it is, without reading it. For
 * the files whose findings all start at an old name: commands and Dependabot names. Any YAML file
 * matches the command kind, and an OpenAPI document of megabytes is read in seconds, for nothing.
 * A text that expands a variable which a YAML file sets to the old generator is read too: the
 * flags after `$GEN` in a script that a job runs are the generator's. So is a file that make or
 * Compose reads with one that names an old package (linked-files.ts).
 */
export const whenNamed =
  (migrate: FileKind["migrate"]): FileKind["migrate"] =>
  (text, path, context) =>
    mayNameGenerator(text) ||
    usesVariable(text, context.yamlReach.generatorVariables) ||
    context.linkedFiles.has(path)
      ? migrate(text, path, context)
      : unchanged(text);

/**
 * A CI file's migration (`whenNamed`), where a CI file that names no original package but may
 * hand a file to a shell (`cat ci/a.txt ci/b.txt | sh`) and cannot be read gets the step for an
 * unreadable config (round 24): the files it runs are not known, so they are not read either.
 */
export const whenNamedOrRunning =
  (migrate: FileKind["migrate"]): FileKind["migrate"] =>
  (text, path, context) => {
    const named = whenNamed(migrate);
    if (!isCiConfigFile(path) || mayNameGenerator(text) || !mayRunFile(text)) {
      return named(text, path, context);
    }
    const read = context.readers.yaml.read(text);
    const offset = read.kind === "unreadable" ? read.offset : undefined;
    return read.kind === "unreadable"
      ? { ...unchanged(text), manualSteps: [unreadableStep(text, offset)] }
      : named(text, path, context);
  };
