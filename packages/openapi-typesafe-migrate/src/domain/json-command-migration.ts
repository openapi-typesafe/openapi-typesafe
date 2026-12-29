import { type Finding, flagFindings } from "./argument-findings.js";
import { scriptTextPath } from "./call-graph/shell-bodies.js";
import { openSet } from "./closed-set.js";
import { type CommandPathPattern, isCommandPath } from "./command-paths.js";
import type { DocumentString } from "./config-documents.js";
import { appendAll, pushTo } from "./list-append.js";
import type { Change, FileMigration, ManualStep } from "./migration-findings.js";
import { commandTextFindings, migrationOf } from "./script-migration.js";
import { callerArgumentsSteps, type PassedFlags } from "./shell-policy/caller-arguments.js";
import { assignedCallSteps } from "./shell-policy/script-call-findings.js";
import type { ScriptCallerGraph } from "./shell-policy/shell-effects.js";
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

/** What the scripts of a manifest are read with, beyond the manifest itself. */
export interface ScriptSurroundings {
  /** The path of the manifest. */
  readonly manifest: string;
  /** The project's call graph with the calls of a script's text, where its callers are read. */
  readonly graphOf: (name: string, text: string) => ScriptCallerGraph | undefined;
  /** Whether callers pass a script words that set names of the make call it runs. */
  readonly passesMakeNames: (name: string) => boolean;
}

/** The callers of a script run alone, whose words the tool does not see. */
const UNSEEN_WORDS: PassedFlags = openSet("no-visible-caller");

/** A command string of the file, with what the tool found in it. */
interface ReadString {
  readonly found: DocumentString;
  readonly location: string;
  readonly name: string | undefined;
  readonly findings: readonly Finding[];
}

function readString(found: DocumentString, around: ScriptSurroundings | undefined): ReadString {
  const location = found.path.join(".");
  const name = scriptName(found);
  const graph = name === undefined ? undefined : around?.graphOf(name, found.value);
  return { found, location, name, findings: commandTextFindings(found.value, location, graph) };
}

/**
 * The renames of the old flags that the scripts of the manifest pass to a generator renamed in
 * another script, by the path of the text that holds each. A generator whose name is not renamed
 * in the end keeps its callers' flags as they are.
 */
function callerRenames(read: readonly ReadString[]): ReadonlyMap<string, SiteRename[]> {
  const renames = new Map<string, SiteRename[]>();
  for (const { findings } of read) {
    const isRenamed = findings.some(({ change }) => change?.kind === "command-renamed");
    for (const { path, words } of findings.flatMap(({ callerSites = [] }) => callerSites)) {
      for (const word of isRenamed ? words : []) {
        pushTo(renames, path, (location) => flagFindings(word, () => location));
      }
    }
  }
  return renames;
}

/** The rename of a flag in a script's text, whose change names the script's location. */
type SiteRename = (location: string) => readonly Finding[];

/**
 * The step at a script whose make call gets command-line names from its callers: run alone, it
 * gives make other values (ADR-048, eighteenth review).
 */
const makeNameSteps = ({ name, location }: ReadString, around: ScriptSurroundings) =>
  name !== undefined && around.passesMakeNames(name)
    ? callerArgumentsSteps(0, UNSEEN_WORDS, () => location)
    : [];

/**
 * Migrate the command strings of a JSON config whose key paths match one of `patterns`. The
 * callers of a package.json script that runs the generator are read from the project's call
 * graph (shell-policy/graph-caller-steps.ts): those of other scripts of the manifest are renamed
 * with it where they are sure, and any other that passes an old flag keeps the script's name.
 */
export function migrateJsonCommands(
  text: string,
  strings: readonly DocumentString[],
  patterns: readonly CommandPathPattern[],
  around?: ScriptSurroundings,
): FileMigration {
  const read = strings
    .filter((string) => isCommandPath(string.path, patterns))
    .map((found) => readString(found, around));
  const texts = new Map(read.flatMap(({ name, found }) => (name ? [[name, found.value]] : [])));
  const renames = callerRenames(read);
  const changes: Change[] = [];
  const manualSteps: ManualStep[] = [];
  const edits: TextEdit[] = [];
  for (const one of read) {
    const { found, name, location, findings } = one;
    const path = around && name && scriptTextPath(around.manifest, name);
    const sites = path ? (renames.get(path) ?? []).flatMap((rename) => rename(location)) : [];
    const steps = around === undefined ? [] : makeNameSteps(one, around);
    const migration = migrationOf(found.value, [...findings, ...sites, ...steps]);
    appendAll(changes, migration.changes);
    appendAll(manualSteps, migration.manualSteps);
    appendAll(manualSteps, name ? assignedCallSteps(found.value, location, texts) : []);
    if (migration.text !== found.value) {
      edits.push({ start: found.start, end: found.end, text: JSON.stringify(migration.text) });
    }
  }
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}
