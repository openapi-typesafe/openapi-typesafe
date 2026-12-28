import { openSet } from "./closed-set.js";
import type { CommandMigration } from "./command-migration.js";
import { type CommandPathPattern, isCommandPath } from "./command-paths.js";
import type { DocumentString } from "./config-documents.js";
import { callerRefusal, withKeptAt } from "./linked-renames.js";
import { appendAll } from "./list-append.js";
import type { Change, FileMigration, ManualStep } from "./migration-findings.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import { NO_SCRIPTS, type PackageScripts, passedTo, scriptsOf } from "./package-scripts.js";
import { migrateCommand } from "./script-migration.js";
import { callerArgumentsSteps, type PassedFlags } from "./shell-policy/caller-arguments.js";
import {
  type ScriptCallRenames,
  type ScriptScopes,
  scriptCallRefusals,
  scriptCallRenames,
  scriptCallSteps,
} from "./shell-policy/script-call-findings.js";
import type { CallerSite } from "./shell-policy/script-run-flags.js";
import { applyTextEdits, type TextEdit } from "./text-edits.js";
import type { CallerFlags } from "./variable-flag-steps.js";

const COMMAND_RENAMED = "command-renamed";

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
  /**
   * The scripts of other manifests that run a script by its name: their old flags refuse its
   * rename, and their steps are given with their own manifest (script-call-findings.ts).
   */
  readonly manifestCallers?: ((name: string) => readonly CallerSite[]) | undefined;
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
  const passed = (site: CallerSite) => passedTo(scopes.own, name, site.passed);
  return [...own, ...callers.flatMap((site) => callerSteps(site.location, passed(site)))];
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
  const read = [...migrated].map(([found, original]) => readString(found, original, scopes));
  const decided = decidedScripts(read, scopes, around);
  const changes: Change[] = [];
  const manualSteps: ManualStep[] = [];
  const edits: TextEdit[] = [];
  for (const { found, renamed, migration, calls } of decided) {
    appendAll(changes, [...(renamed?.changes ?? []), ...migration.changes]);
    appendAll(manualSteps, [...migration.manualSteps, ...calls]);
    if (migration.text !== found.value) {
      edits.push({ start: found.start, end: found.end, text: JSON.stringify(migration.text) });
    }
  }
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}

/** A command string of the file, with the flags its calls of other scripts pass renamed. */
interface ReadString {
  readonly found: DocumentString;
  readonly location: string;
  readonly name: string | undefined;
  readonly renamed: ScriptCallRenames | undefined;
  readonly value: string;
  readonly migration: CommandMigration;
}

function readString(
  found: DocumentString,
  original: CommandMigration,
  scopes: ScriptScopes,
): ReadString {
  const location = found.path.join(".");
  const name = scriptName(found);
  const renamed = name === undefined ? undefined : scriptCallRenames(found.value, location, scopes);
  const value = renamed?.text ?? found.value;
  const migration = value === found.value ? original : migrateCommand(value, location);
  return { found, location, name, renamed, value, migration };
}

/** A command string as decided: its migration, and the steps of its calls and callers. */
interface DecidedString extends ReadString {
  readonly calls: readonly ManualStep[];
}

/**
 * The strings with each script that runs the generator decided with its callers as one group
 * (linked-renames.ts): a caller in the manifest or another file that passes it old flags keeps
 * its old name, and the steps at both ends name each other.
 */
function decidedScripts(
  read: readonly ReadString[],
  scopes: ScriptScopes,
  around: ScriptSurroundings,
): DecidedString[] {
  const inner = new Map(
    read.flatMap(({ value, location, name }) =>
      name === undefined ? [] : scriptCallRefusals(value, location, scopes),
    ),
  );
  const outside = new Map(read.map((one) => [one, outsideSteps(one, scopes, around)] as const));
  const kept = new Map<string, string>();
  const migrations = new Map(
    read.map((one) => {
      const callers = [...(outside.get(one) ?? []), ...manifestSteps(one, scopes, around)];
      const refusal = refusalOf(one, inner, callers);
      const migration = refusal === undefined ? one.migration : keptScript(one, refusal);
      if (migration !== one.migration && one.name !== undefined) {
        kept.set(one.name, one.location);
      }
      return [one, migration] as const;
    }),
  );
  return read.map((one) => decidedString(one, migrations, { scopes, kept, outside }));
}

/** The steps at the places of other files that run a script (outsideCallSteps). */
const outsideSteps = (one: ReadString, scopes: ScriptScopes, around: ScriptSurroundings) =>
  one.name === undefined ? [] : outsideCallSteps(one.name, one.location, scopes, around);

/** The steps that the scripts of other manifests that run a script give, for its refusal only. */
function manifestSteps(one: ReadString, scopes: ScriptScopes, around: ScriptSurroundings) {
  if (one.name === undefined || !scopes.own.receivers.has(one.name)) {
    return [];
  }
  const callers = around.manifestCallers?.(one.name) ?? [];
  const { name } = one;
  return callers.flatMap((site) =>
    callerSteps(site.location, passedTo(scopes.own, name, site.passed)),
  );
}

/** The caller that keeps a script's rename: one in the manifest, or in another file. */
function refusalOf(
  one: ReadString,
  inner: ReadonlyMap<string, CallerFlags>,
  outside: readonly ManualStep[],
): CallerFlags | undefined {
  const isRenamed = one.migration.changes.some(({ kind }) => kind === COMMAND_RENAMED);
  if (one.name === undefined || !isRenamed) {
    return undefined;
  }
  return inner.get(one.name) ?? callerRefusal(outside);
}

/**
 * A script kept for a caller that passes it old flags: its text as written (with the renames of
 * its own calls of other scripts), and one step at it that names the caller.
 */
function keptScript(one: ReadString, refusal: CallerFlags): CommandMigration {
  const manualStep: ManualStep = {
    kind: "old-name-in-command",
    location: one.location,
    word: GENERATOR_COMMAND,
    calledWith: refusal,
  };
  return { text: one.value, changes: [], manualSteps: [manualStep] };
}

/** What a decided string is decided with. */
interface Decisions {
  readonly scopes: ScriptScopes;
  /** The kept scripts, with where each kept the generator's name. */
  readonly kept: ReadonlyMap<string, string>;
  readonly outside: ReadonlyMap<ReadString, readonly ManualStep[]>;
}

/** A string with its decided migration and the steps of its calls and callers. */
function decidedString(
  one: ReadString,
  migrations: ReadonlyMap<ReadString, CommandMigration>,
  { scopes, kept, outside }: Decisions,
): DecidedString {
  const migration = migrations.get(one) ?? one.migration;
  if (one.name === undefined) {
    return { ...one, migration, calls: [] };
  }
  const keptAt = kept.get(one.name);
  const callers = outside.get(one) ?? [];
  const calls = [
    ...scriptCallSteps(one.value, one.location, scopes, (name) => kept.get(name)),
    ...(keptAt === undefined ? callers : callers.map((step) => withKeptAt(step, keptAt))),
  ];
  return { ...one, migration, calls };
}
