/**
 * The packages that filters select by name (pnpm, bun and turbo docs, "Filtering"): `--filter web`
 * names a package by its `name`. Any other form (a path `./apps/*`, a glob, a dependency walk
 * `web...`, a git range `[HEAD^1]`, an exclusion `!web`, a value the run gives) selects packages
 * the tool does not work out.
 */

/** A package name as npm writes it: `api`, `@acme/api`. */
const PACKAGE_NAME_RE = /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/;
const WALK = "..";

/** The names, where there is a filter and each of them is a plain name; else undefined. */
export function plainPackageNames(
  filters: readonly (string | undefined)[],
): readonly string[] | undefined {
  const isPlain = (filter: string | undefined): filter is string =>
    filter !== undefined && PACKAGE_NAME_RE.test(filter) && !filter.includes(WALK);
  return filters.length > 0 && filters.every(isPlain) ? filters : undefined;
}
