import { commandStringSteps } from "../domain/command-strings.js";
import { unreadableConfig } from "../domain/config-documents.js";
import { localPackagesFor, undeclaredImportSteps } from "../domain/declared-packages.js";
import { commandSpan } from "../domain/host-scripts.js";
import { isJestConfig, jestScriptSteps } from "../domain/jest-config.js";
import { type FileMigration, unchanged } from "../domain/migration-findings.js";
import { mayNameGenerator } from "../domain/package-names.js";
import type { Span } from "../domain/source/span.js";
import {
  importedSpecifiers,
  migrateModuleSpecifiers,
  type SourceString,
} from "../domain/source-migration.js";
import { migrateStartedCommands } from "../domain/started-commands.js";
import { lineLocator } from "../domain/text-lines.js";
import { chain, type MigrationContext, withSteps } from "./config-steps.js";
import { SourceTooDeepError } from "./ports.js";
import { baseName } from "./project-file-names.js";

/** A source file, or a manual step for one that nests too deep for the parser. */
export function migrateSource(
  text: string,
  path: string,
  context: MigrationContext,
): FileMigration {
  try {
    return migrateParsedSource(text, path, context);
  } catch (error) {
    if (error instanceof SourceTooDeepError) {
      return unreadableConfig(text, undefined);
    }
    throw error;
  }
}

/**
 * The commands that a source file starts itself, migrated, and where the ones decided are in the
 * new text: their strings have their rename or their step already.
 */
function startedCommands(text: string, path: string, context: MigrationContext) {
  if (!mayNameGenerator(text)) {
    return { migration: unchanged(text), spans: [] };
  }
  const { programs } = context.sourcedScripts;
  const lineOf = lineLocator(text);
  const locate = (offset: number): string => `${path}:${lineOf(offset)}`;
  const commands = context.scanner.commands(text, path);
  const { decided, ...migration } = migrateStartedCommands(text, commands, locate, programs);
  // A rename moves the strings after it but no call, so the commands stand in the same order.
  const renamed =
    migration.text === text ? commands : context.scanner.commands(migration.text, path);
  return { migration, spans: renamed.filter((_, index) => decided.has(index)).map(commandSpan) };
}

/** The strings of a file outside the commands decided already; a specifier is never in one. */
function otherStrings(strings: readonly SourceString[], spans: readonly Span[]): SourceString[] {
  let next = 0;
  let coveredTo = 0;
  // Both lists are in the order of the text, so one walk over them does it.
  return strings.filter(({ start, end, isModuleSpecifier }) => {
    for (let span = spans[next]; span !== undefined && span.start <= start; span = spans[next]) {
      coveredTo = Math.max(coveredTo, span.end);
      next += 1;
    }
    return isModuleSpecifier || end > coveredTo;
  });
}

/**
 * Module specifiers, `transform` callbacks and the commands that the file starts are migrated;
 * the other strings that hold a command are reported.
 */
function migrateParsedSource(source: string, path: string, context: MigrationContext) {
  const { migration, spans } = startedCommands(source, path, context);
  return chain(migration, (text) => migrateStrings(text, path, { context, spans }));
}

/** Module specifiers and `transform` callbacks, and the steps of the other strings. */
function migrateStrings(
  text: string,
  path: string,
  { context, spans }: { readonly context: MigrationContext; readonly spans: readonly Span[] },
): FileMigration {
  const strings = otherStrings(context.scanner.scan(text, path), spans);
  const kept = localPackagesFor(context.manifests, path);
  const migrated = chain(migrateModuleSpecifiers(text, strings, context.version, kept), (renamed) =>
    context.rewriter.rewrite(renamed, path),
  );
  const imports = importedSpecifiers(text, strings);
  const undeclared = undeclaredImportSteps(imports, path, context.manifests);
  const patterns = isJestConfig(baseName(path)) ? jestScriptSteps(text, strings) : [];
  return withSteps(migrated, [...commandStringSteps(text, strings), ...undeclared, ...patterns]);
}
