import { commandStringSteps } from "../domain/command-strings.js";
import { unreadableConfig } from "../domain/config-documents.js";
import { localPackagesFor, undeclaredImportSteps } from "../domain/declared-packages.js";
import { isJestConfig, jestScriptSteps } from "../domain/jest-config.js";
import type { FileMigration } from "../domain/migration-findings.js";
import { importedSpecifiers, migrateModuleSpecifiers } from "../domain/source-migration.js";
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

/** Module specifiers and `transform` callbacks are migrated; command strings are reported. */
function migrateParsedSource(text: string, path: string, context: MigrationContext): FileMigration {
  const strings = context.scanner.scan(text, path);
  const kept = localPackagesFor(context.manifests, path);
  const migrated = chain(migrateModuleSpecifiers(text, strings, context.version, kept), (renamed) =>
    context.rewriter.rewrite(renamed, path),
  );
  const imports = importedSpecifiers(text, strings);
  const undeclared = undeclaredImportSteps(imports, path, context.manifests);
  const patterns = isJestConfig(baseName(path)) ? jestScriptSteps(text, strings) : [];
  return withSteps(migrated, [...commandStringSteps(text, strings), ...undeclared, ...patterns]);
}
