import type { CommandMigration } from "./command-migration.js";
import { type CommandPathPattern, isCommandPath } from "./command-paths.js";
import type { DocumentString } from "./config-documents.js";
import type { Change, FileMigration, ManualStep } from "./migration-findings.js";
import { migrateCommand } from "./script-migration.js";
import { type PackageScripts, scriptCallSteps } from "./shell-policy/script-call-findings.js";
import { applyTextEdits, type TextEdit } from "./text-edits.js";

/**
 * Commands in JSON configs, at the paths of domain/command-paths.ts. Only the strings at those
 * paths are migrated, and each is replaced in place, so the rest of the file keeps its formatting.
 */

/** The key of the package.json scripts, whose commands may run each other by name. */
const SCRIPTS_KEY = "scripts";
const SCRIPT_PATH_LENGTH = 2;

/** The name of the package.json script a string is the command of, if it is one. */
const scriptName = ({ path }: DocumentString): string | undefined =>
  path.length === SCRIPT_PATH_LENGTH && path[0] === SCRIPTS_KEY ? String(path[1]) : undefined;

/** Whether a command's migration found the generator in it: renamed, or left as a step. */
const runsGenerator = ({ changes, manualSteps }: CommandMigration): boolean =>
  changes.some(({ kind }) => kind === "command-renamed") ||
  manualSteps.some(({ kind }) => kind === "old-name-in-command");

/** The scripts of the file, and those whose commands run the generator. */
function packageScripts(migrated: ReadonlyMap<DocumentString, CommandMigration>): PackageScripts {
  const named = [...migrated].flatMap(([found, migration]) => {
    const name = scriptName(found);
    return name === undefined ? [] : [{ name, isGenerator: runsGenerator(migration) }];
  });
  return {
    names: new Set(named.map(({ name }) => name)),
    generators: new Set(named.filter(({ isGenerator }) => isGenerator).map(({ name }) => name)),
  };
}

/** Migrate the command strings of a JSON config whose key paths match one of `patterns`. */
export function migrateJsonCommands(
  text: string,
  strings: readonly DocumentString[],
  patterns: readonly CommandPathPattern[],
): FileMigration {
  const migrated = new Map(
    strings
      .filter((string) => isCommandPath(string.path, patterns))
      .map((found) => [found, migrateCommand(found.value, found.path.join("."))] as const),
  );
  const scripts = packageScripts(migrated);
  const changes: Change[] = [];
  const manualSteps: ManualStep[] = [];
  const edits: TextEdit[] = [];
  for (const [found, migration] of migrated) {
    const location = found.path.join(".");
    const calls =
      scriptName(found) === undefined ? [] : scriptCallSteps(found.value, location, scripts);
    changes.push(...migration.changes);
    manualSteps.push(...migration.manualSteps, ...calls);
    if (migration.text !== found.value) {
      edits.push({ start: found.start, end: found.end, text: JSON.stringify(migration.text) });
    }
  }
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}
