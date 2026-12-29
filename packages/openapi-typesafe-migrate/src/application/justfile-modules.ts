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

type ModuleFindings = ReturnType<typeof justFindings>;

const FINDINGS = new WeakMap<JustSource, ModuleFindings>();
const NO_FINDINGS: ModuleFindings = new Map();

/** The module of a justfile as the call graph read it, or the file alone where it did not. */
function sourceOf(text: string, path: string, { sourcedScripts }: MigrationContext): JustSource {
  const known = sourcedScripts.justSourceOf?.(path);
  return known?.partOf(path)?.text === text ? known : singleSource(path, text);
}

/** The findings of a module by file; none where no file of it names an old package. */
function moduleFindings(source: JustSource, context: MigrationContext): ModuleFindings {
  if (!namesOriginalPackage(source.text)) {
    return NO_FINDINGS;
  }
  return justFindings(source, {
    heldOf: (one) => context.heldValues.get(one),
    graphOf: context.sourcedScripts.recipeGraphOf,
  });
}

/** Migrate one justfile (above); unchanged where no file of its module names an old package. */
export function migrateProjectJustfile(
  text: string,
  path: string,
  context: MigrationContext,
): CommandMigration {
  const source = sourceOf(text, path, context);
  const known = FINDINGS.get(source) ?? moduleFindings(source, context);
  FINDINGS.set(source, known);
  const findings = known.get(path);
  return findings === undefined
    ? { text, changes: [], manualSteps: [] }
    : migrateJustPart(source, path, findings);
}
