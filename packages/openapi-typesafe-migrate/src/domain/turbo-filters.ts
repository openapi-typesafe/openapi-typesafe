/**
 * The packages a `turbo run` filter selects (turbo docs, "Filtering"): `--filter=api`,
 * `--filter api` or `-F api` names a package by its `name`. Any other form (a path `./apps/*`, a
 * glob, a dependency walk `api...`, a git range `[HEAD^1]`, an exclusion `!api`) selects packages
 * the tool does not work out, so the call is read as one in every package.
 */

const FILTER_OPTION = "--filter";
const SHORT_FILTER_OPTION = "-F";
const OPTION_VALUE = "=";
const END_OF_OPTIONS = "--";
/** A package name as npm writes it: `api`, `@acme/api`. */
const PACKAGE_NAME_RE = /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/;
const WALK = "..";

/** The package names the filters of a turbo call select; undefined for every package. */
export function turboFilteredPackages(words: readonly string[]): string[] | undefined {
  const end = words.indexOf(END_OF_OPTIONS);
  const own = end < 0 ? words : words.slice(0, end);
  const filters: (string | undefined)[] = [];
  own.forEach((word, at) => {
    const [option = "", value] = word.split(OPTION_VALUE, 2);
    const isFilter = option === FILTER_OPTION || option === SHORT_FILTER_OPTION;
    if (isFilter) {
      filters.push(value ?? own[at + 1]);
    }
  });
  const isPlain = (filter: string | undefined): filter is string =>
    filter !== undefined && PACKAGE_NAME_RE.test(filter) && !filter.includes(WALK);
  return filters.length > 0 && filters.every(isPlain) ? filters : undefined;
}
