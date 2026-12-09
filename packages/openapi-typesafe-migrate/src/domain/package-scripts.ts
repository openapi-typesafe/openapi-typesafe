import type { CommandMigration } from "./command-migration.js";
import { isMap, isScalar, type TreeMap, textEntries, valuesAt } from "./config-tree.js";
import { FLAG_RENAMES } from "./package-names.js";
import { migrateCommand } from "./script-migration.js";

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
}

export const NO_SCRIPTS: PackageScripts = {
  names: new Set(),
  receivers: new Set(),
  renaming: new Set(),
};

const SCRIPTS_FIELD = "scripts";
const NO_LOCATION = "";
/** An old flag appended to a script's command, to read where its callers' words go. */
const PROBE_FLAG = "-it";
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
  if (!runsGenerator(migration)) {
    return "elsewhere";
  }
  const probe = migrateCommand(`${text}${WORD_SEPARATOR}${PROBE_FLAG}`, NO_LOCATION);
  const renamed = `${WORD_SEPARATOR}${FLAG_RENAMES.get(PROBE_FLAG)}`;
  if (probe.text.endsWith(renamed) && probe.manualSteps.length === migration.manualSteps.length) {
    return "renamed";
  }
  return probe.manualSteps.length > migration.manualSteps.length ? "kept" : "elsewhere";
}

/** One script: its name, its command, and the command's migration. */
export interface ScriptCommand {
  readonly name: string;
  readonly text: string;
  readonly migration: CommandMigration;
}

/** The scripts of named commands (above). */
export function scriptsOf(commands: readonly ScriptCommand[]): PackageScripts {
  const reaches = commands.map(({ name, text, migration }) => ({
    name,
    reach: appendedReach(text, migration),
  }));
  const named = (keep: (reach: Reach) => boolean) =>
    new Set(reaches.filter(({ reach }) => keep(reach)).map(({ name }) => name));
  return {
    names: new Set(commands.map(({ name }) => name)),
    receivers: named((reach) => reach !== "elsewhere"),
    renaming: named((reach) => reach === "renamed"),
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
});
