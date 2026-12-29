import type { CommandMigration } from "../domain/command-migration.js";
import { type JustSource, singleSource } from "../domain/just-source.js";
import { justFindings, migrateJustPart } from "../domain/justfile-migration.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import type { MigrationContext } from "./config-steps.js";

/**
 * The justfiles of the project, each migrated with the files that imports join it to: a variable
 * of one may hold the generator that a recipe of another runs, so the findings of a module are
 * read once, and each file takes its own.
 */

const FINDINGS = new WeakMap<JustSource, ReturnType<typeof justFindings>>();

/** The module of a justfile as the call graph read it, or the file alone where it did not. */
function sourceOf(text: string, path: string, { sourcedScripts }: MigrationContext): JustSource {
  const known = sourcedScripts.justSourceOf?.(path);
  const isRead = known?.parts.some((part) => part.path === path && part.text === text) === true;
  return known !== undefined && isRead ? known : singleSource(path, text);
}

/** Migrate one justfile (above); unchanged where no file of its module names an old package. */
export function migrateProjectJustfile(
  text: string,
  path: string,
  context: MigrationContext,
): CommandMigration {
  const source = sourceOf(text, path, context);
  if (!namesOriginalPackage(source.text)) {
    return { text, changes: [], manualSteps: [] };
  }
  const findings =
    FINDINGS.get(source) ??
    justFindings(source, {
      heldOf: (one) => context.heldValues.get(one),
      graphOf: context.sourcedScripts.recipeGraphOf,
    });
  FINDINGS.set(source, findings);
  return migrateJustPart(source, path, findings.get(path) ?? []);
}
