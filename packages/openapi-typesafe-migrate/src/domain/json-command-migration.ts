import { openSet } from "./closed-set.js";
import type { CommandMigration } from "./command-migration.js";
import { type CommandPathPattern, isCommandPath } from "./command-paths.js";
import type { DocumentString } from "./config-documents.js";
import type { Change, FileMigration, ManualStep } from "./migration-findings.js";
import { NO_SCRIPTS, type PackageScripts, scriptsOf } from "./package-scripts.js";
import { migrateCommand } from "./script-migration.js";
import { callerArgumentsSteps, type PassedFlags } from "./shell-policy/caller-arguments.js";
import {
  type ScriptScopes,
  scriptCallRenames,
  scriptCallSteps,
} from "./shell-policy/script-call-findings.js";
import type { CallerSite } from "./shell-policy/script-run-flags.js";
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

/** The scripts of the file, and those whose appended words reach the generator. */
const ownScripts = (migrated: ReadonlyMap<DocumentString, CommandMigration>): PackageScripts =>
  scriptsOf(
    [...migrated].flatMap(([found, migration]) => {
      const name = scriptName(found);
      return name === undefined ? [] : [{ name, text: found.value, migration }];
    }),
  );

/** What the scripts of a manifest are read with, beyond the manifest itself. */
export interface ScriptSurroundings {
  /** The scripts of every package of the project, which a call across a workspace may run. */
  readonly workspace?: PackageScripts | undefined;
  /** The places of other files that run a script by its name (package-script-sites.ts). */
  readonly outsideCallers?: ((name: string) => readonly CallerSite[]) | undefined;
  /** Whether callers pass a script words that set names of the make call it runs. */
  readonly passesMakeNames?: ((name: string) => boolean) | undefined;
}

/** The step of a caller site: the old flags it passes, or that it passes words not seen. */
const callerSteps = (location: string, passed: PassedFlags) =>
  callerArgumentsSteps(0, passed, () => location).flatMap(({ manualStep }) => manualStep ?? []);

/** The callers of a script run alone, whose words the tool does not see. */
const UNSEEN_WORDS: PassedFlags = openSet("no-visible-caller");

/**
 * The steps at the places of other files that run a script that runs the generator, where they
 * pass old flags or words the tool does not see, and the step at a script whose make call gets
 * command-line names from its callers: run alone, it gives make other values (ADR-048,
 * eighteenth review).
 */
function outsideCallSteps(
  name: string,
  location: string,
  scopes: ScriptScopes,
  around: ScriptSurroundings,
) {
  const own = around.passesMakeNames?.(name) === true ? callerSteps(location, UNSEEN_WORDS) : [];
  if (!scopes.own.receivers.has(name)) {
    return own;
  }
  const callers = around.outsideCallers?.(name) ?? [];
  return [...own, ...callers.flatMap((site) => callerSteps(site.location, site.passed))];
}

/**
 * Migrate the command strings of a JSON config whose key paths match one of `patterns`. A
 * package.json script that calls another package's script across a workspace (`pnpm -r gen`)
 * resolves it in the workspace's scripts; a script that runs the generator gets a step at the
 * places of other files that run it with old flags.
 */
export function migrateJsonCommands(
  text: string,
  strings: readonly DocumentString[],
  patterns: readonly CommandPathPattern[],
  around: ScriptSurroundings = {},
): FileMigration {
  const migrated = new Map(
    strings
      .filter((string) => isCommandPath(string.path, patterns))
      .map((found) => [found, migrateCommand(found.value, found.path.join("."))] as const),
  );
  const scopes = { own: ownScripts(migrated), workspace: around.workspace ?? NO_SCRIPTS };
  const changes: Change[] = [];
  const manualSteps: ManualStep[] = [];
  const edits: TextEdit[] = [];
  for (const [found, original] of migrated) {
    const location = found.path.join(".");
    const name = scriptName(found);
    const renamed =
      name === undefined ? undefined : scriptCallRenames(found.value, location, scopes);
    const value = renamed?.text ?? found.value;
    const migration = value === found.value ? original : migrateCommand(value, location);
    const calls =
      name === undefined
        ? []
        : [
            ...scriptCallSteps(value, location, scopes),
            ...outsideCallSteps(name, location, scopes, around),
          ];
    changes.push(...(renamed?.changes ?? []), ...migration.changes);
    manualSteps.push(...migration.manualSteps, ...calls);
    if (migration.text !== found.value) {
      edits.push({ start: found.start, end: found.end, text: JSON.stringify(migration.text) });
    }
  }
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}
