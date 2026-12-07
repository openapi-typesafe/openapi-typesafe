import type { CommandMigration } from "./command-migration.js";
import { isMap, isScalar, type TreeMap, textEntries, valuesAt } from "./config-tree.js";
import { migrateCommand } from "./script-migration.js";

/**
 * The scripts of a package.json: their names, and those whose commands run the generator. A
 * script that another script calls with words appends them to the generator's words
 * (package-script-calls.ts), so the caller gets a step where it passes an old flag.
 */

export interface PackageScripts {
  readonly names: ReadonlySet<string>;
  readonly generators: ReadonlySet<string>;
}

export const NO_SCRIPTS: PackageScripts = { names: new Set(), generators: new Set() };

const SCRIPTS_FIELD = "scripts";
const NO_LOCATION = "";

/** Whether a command's migration found the generator in it: renamed, or left as a step. */
export const runsGenerator = ({ changes, manualSteps }: CommandMigration): boolean =>
  changes.some(({ kind }) => kind === "command-renamed") ||
  manualSteps.some(({ kind }) => kind === "old-name-in-command");

/** The scripts of named commands, given as name and the command's migration. */
export function scriptsOf(
  commands: readonly { name: string; migration: CommandMigration }[],
): PackageScripts {
  return {
    names: new Set(commands.map(({ name }) => name)),
    generators: new Set(
      commands.filter(({ migration }) => runsGenerator(migration)).map(({ name }) => name),
    ),
  };
}

/** The scripts of a parsed manifest. */
export function manifestScripts(manifest: TreeMap): PackageScripts {
  const commands = valuesAt(manifest, SCRIPTS_FIELD)
    .filter(isMap)
    .flatMap(textEntries)
    .flatMap(({ key, value }) =>
      isScalar(value)
        ? [{ name: key.value, migration: migrateCommand(value.value, NO_LOCATION) }]
        : [],
    );
  return scriptsOf(commands);
}

/** The scripts of several packages together: the names any package of a workspace may call. */
export const mergedScripts = (all: readonly PackageScripts[]): PackageScripts => ({
  names: new Set(all.flatMap(({ names }) => [...names])),
  generators: new Set(all.flatMap(({ generators }) => [...generators])),
});
