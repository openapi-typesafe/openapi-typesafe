import { closedSet } from "./closed-set.js";
import type { CommandMigration } from "./command-migration.js";
import { isMap, isScalar, type TreeMap, textEntries, valuesAt } from "./config-tree.js";
import { FLAG_RENAMES } from "./package-names.js";
import { lastTakesAppended } from "./project-commands.js";
import { migrateCommand } from "./script-migration.js";
import type { PassedFlags } from "./shell-policy/caller-arguments.js";
import { ownParsedCommands } from "./shell-policy/parsed-commands.js";
import { textScriptCalls } from "./shell-policy/script-call-targets.js";
import type { ShellWord } from "./shell-word-parts.js";

const CALLER_ARGUMENTS = "caller-arguments";

/**
 * The scripts of a package.json: their names, and those whose appended words reach the
 * generator. A package manager appends the words of a call to the script's command
 * (package-script-calls.ts), so a caller that passes an old flag to such a script gets a step or
 * a rename. A script whose generator does not get them (`npx openapi-typescript a.yaml && echo
 * ok`, `… | cat`, `… # gen`) passes the words to another program, so its callers need nothing.
 */

export interface PackageScripts {
  readonly names: ReadonlySet<string>;
  /** The scripts whose appended words reach the generator: their callers' words are its own. */
  readonly receivers: ReadonlySet<string>;
  /** The receivers whose appended old flags the tool renames with the generator (below). */
  readonly renaming: ReadonlySet<string>;
  /**
   * The receivers where a word the tool does not see may be an old flag: their appended words
   * reach a place where the generator takes a flag (call-graph/flag-places.ts). A caller's
   * unseen words reach the spec or an option's value of the others, so only its seen old flags
   * count there (`passedTo`).
   */
  readonly openReceivers: ReadonlySet<string>;
  /** The commands of the scripts by name, where the scripts are read from one manifest. */
  readonly texts?: ReadonlyMap<string, string>;
}

export const NO_SCRIPTS: PackageScripts = {
  names: new Set(),
  receivers: new Set(),
  renaming: new Set(),
  openReceivers: new Set(),
};

/**
 * What a caller's words give a script of `scripts`: all it passes where unseen words may reach
 * a flag place of the generator, else only the old flags it writes.
 */
export const passedTo = (scripts: PackageScripts, name: string, passed: PassedFlags) =>
  scripts.openReceivers.has(name) ? passed : closedSet(passed.items);

const SCRIPTS_FIELD = "scripts";
const NO_LOCATION = "";
/** An old flag appended to a script's command, to read where its callers' words go. */
const PROBE_FLAG = "-it";
/** A word the tool does not see, appended to read whether such words may be old flags. */
const UNSEEN_PROBE = '"$UNSEEN_WORDS"';
const WORD_SEPARATOR = " ";

/** Whether a command's migration found the generator in it: renamed, or left as a step. */
export const runsGenerator = ({ changes, manualSteps }: CommandMigration): boolean =>
  changes.some(({ kind }) => kind === "command-renamed") ||
  manualSteps.some(({ kind }) => kind === "old-name-in-command");

/** Where the words appended to a script's command go: to the generator, renamed or not. */
type Reach = "renamed" | "kept" | "elsewhere";

/**
 * Where a caller's words go (ADR-048, nineteenth review), read by the one policy: the command
 * is migrated again with an old flag appended, as the package manager appends it. Where the
 * appended flag is renamed, the generator gets the words and the tool renames them; where the
 * migration gives a step more, the generator may get them; else they go to another program or
 * to a comment.
 */
function appendedReach(text: string, migration: CommandMigration): Reach {
  if (!runsGenerator(migration) || !lastTakesAppended(text)) {
    return "elsewhere";
  }
  // A script that already passes outside words on (`sh -c '… "$@"' sh`) gives its callers'
  // words to the generator, though its own step does not grow (ADR-048, twentieth review).
  if (migration.manualSteps.some(({ kind }) => kind === CALLER_ARGUMENTS)) {
    return "kept";
  }
  const probe = migrateCommand(`${text}${WORD_SEPARATOR}${PROBE_FLAG}`, NO_LOCATION);
  const renamed = `${WORD_SEPARATOR}${FLAG_RENAMES.get(PROBE_FLAG)}`;
  if (probe.text.endsWith(renamed) && probe.manualSteps.length === migration.manualSteps.length) {
    return "renamed";
  }
  return probe.manualSteps.length > migration.manualSteps.length ? "kept" : "elsewhere";
}

/**
 * Whether a word the tool does not see, appended to a receiver's command, may be an old flag:
 * the command passes outside words on already, or the migration of the command with such a word
 * appended gives a step more, which the one predicate gives only at a flag place.
 */
function takesUnseenFlags(text: string, migration: CommandMigration): boolean {
  if (migration.manualSteps.some(({ kind }) => kind === CALLER_ARGUMENTS)) {
    return true;
  }
  const probe = migrateCommand(`${text}${WORD_SEPARATOR}${UNSEEN_PROBE}`, NO_LOCATION);
  return probe.manualSteps.length > migration.manualSteps.length;
}

/** One script: its name, its command, and the command's migration. */
export interface ScriptCommand {
  readonly name: string;
  readonly text: string;
  readonly migration: CommandMigration;
}

/**
 * The scripts of the same manifest a script's appended words go on to: its last command runs
 * them in place and passes the words on (`"m": "npm run g --"`; script-call-targets.ts).
 */
function passedOnTo(text: string, names: ReadonlySet<string>): string[] {
  const probed = `${text}${WORD_SEPARATOR}${PROBE_FLAG}`;
  const lastStart = (ownParsedCommands(probed).at(-1)?.[0] as ShellWord | undefined)?.start;
  if (!lastTakesAppended(text)) {
    return [];
  }
  return textScriptCalls(probed, { own: names, workspace: new Set() })
    .filter(({ words, passed, isMoved, isAnyScript }) => {
      const isLast = (words[0] as ShellWord).start === lastStart;
      return isLast && !isMoved && !isAnyScript && passed.at(-1) === PROBE_FLAG;
    })
    .map(({ name }) => name);
}

/** The scripts that pass their appended words on to each script (above), read once. */
function passersOf(commands: readonly ScriptCommand[]): ReadonlyMap<string, readonly string[]> {
  const names = new Set(commands.map(({ name }) => name));
  const passers = new Map<string, string[]>();
  for (const { name, text } of commands) {
    for (const callee of passedOnTo(text, names)) {
      const list = passers.get(callee) ?? [];
      list.push(name);
      passers.set(callee, list);
    }
  }
  return passers;
}

/**
 * The scripts whose appended words reach one of `scripts` through scripts of the same manifest
 * that pass them on (ADR-048, twentieth review), each found once by a walk back from them.
 */
function passingTo(passers: ReadonlyMap<string, readonly string[]>, scripts: ReadonlySet<string>) {
  const found = new Set(scripts);
  const pending = [...scripts];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const fresh = (passers.get(next) ?? []).filter((name) => !found.has(name));
    for (const name of fresh) {
      found.add(name);
      pending.push(name);
    }
  }
  return found;
}

/** The scripts of named commands (above). */
export function scriptsOf(commands: readonly ScriptCommand[]): PackageScripts {
  const reaches = commands.map(({ name, text, migration }) => ({
    name,
    reach: appendedReach(text, migration),
  }));
  const named = (keep: (reach: Reach) => boolean) =>
    new Set(reaches.filter(({ reach }) => keep(reach)).map(({ name }) => name));
  const receivers = named((reach) => reach !== "elsewhere");
  const open = new Set(
    commands
      .filter(
        ({ name, text, migration }) => receivers.has(name) && takesUnseenFlags(text, migration),
      )
      .map(({ name }) => name),
  );
  const passers = receivers.size === 0 ? new Map() : passersOf(commands);
  return {
    names: new Set(commands.map(({ name }) => name)),
    receivers: passingTo(passers, receivers),
    renaming: named((reach) => reach === "renamed"),
    openReceivers: passingTo(passers, open),
    texts: new Map(commands.map(({ name, text }) => [name, text])),
  };
}

/** The scripts of a parsed manifest. */
export function manifestScripts(manifest: TreeMap): PackageScripts {
  const commands = valuesAt(manifest, SCRIPTS_FIELD)
    .filter(isMap)
    .flatMap(textEntries)
    .flatMap(({ key, value }) =>
      isScalar(value)
        ? [
            {
              name: key.value,
              text: value.value,
              migration: migrateCommand(value.value, NO_LOCATION),
            },
          ]
        : [],
    );
  return scriptsOf(commands);
}

/** The scripts of several packages together: the names any package of a workspace may call. */
export const mergedScripts = (all: readonly PackageScripts[]): PackageScripts => ({
  names: new Set(all.flatMap(({ names }) => [...names])),
  receivers: new Set(all.flatMap(({ receivers }) => [...receivers])),
  renaming: new Set(all.flatMap(({ renaming }) => [...renaming])),
  openReceivers: new Set(all.flatMap(({ openReceivers }) => [...openReceivers])),
});
