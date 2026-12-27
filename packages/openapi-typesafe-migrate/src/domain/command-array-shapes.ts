import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * Whether the items of a list are the words of one command of the old generator (rounds 23 to
 * 25): the old name is an item after a launcher (`npx`, `yarn`, `pnpm exec`, `npm exec --`,
 * `node` with a path; options between), or the first item, run by its path or with an option
 * after it. A list of names (`["openapi-typescript", "openapi-fetch"]`) or a name and a file is
 * data. The items are the values a parser gives, with their escapes decoded.
 */

/** The launchers that run a package by its name, as list items. */
export const ARRAY_LAUNCHERS: ReadonlySet<string> = new Set([
  ...["npx", "bunx", "pnpx", "dlx", "exec", "x"],
  ...["yarn", "pnpm"],
]);
/** `node` runs a file: the old name is run by it only as a path (`node_modules/.bin/…`). */
const PATH_LAUNCHERS: ReadonlySet<string> = new Set(["node"]);
const OPTION = "-";
const PATH_SEPARATOR = "/";

/** The base name of an item that names a program by its path. */
export const itemBaseName = (value: string): string => value.split(PATH_SEPARATOR).at(-1) ?? "";
const isPath = (value: string): boolean => value.includes(PATH_SEPARATOR);

/** The launcher before the item at `index`, past the options between them. */
function launcherBefore(values: readonly string[], index: number): string | undefined {
  let before = index - 1;
  while (before >= 0 && values[before]?.startsWith(OPTION) === true) {
    before -= 1;
  }
  return values[before];
}

/** Whether the item at `index` starts the command of the old generator (above). */
export function isCommandItemAt(values: readonly string[], index: number): boolean {
  const value = values[index] ?? "";
  if (itemBaseName(value) !== GENERATOR_COMMAND) {
    return false;
  }
  const launcher = itemBaseName(launcherBefore(values, index) ?? "");
  if (ARRAY_LAUNCHERS.has(launcher) || (PATH_LAUNCHERS.has(launcher) && isPath(value))) {
    return true;
  }
  const hasOption = values.slice(index + 1).some((item) => item.startsWith(OPTION));
  return index === 0 && (isPath(value) || hasOption);
}

/** The index of the item that starts a command of the old generator, or -1 for none. */
export const commandItemIndex = (values: readonly string[]): number =>
  values.findIndex((_, index) => isCommandItemAt(values, index));
