import { plainPackageNames } from "./package-filters.js";

/**
 * The packages a `turbo run` filter selects (turbo docs, "Filtering"): `--filter=api`,
 * `--filter api` or `-F api`, each a plain name (package-filters.ts); with any other form the
 * call is read as one in every package.
 */

const FILTER_OPTION = "--filter";
const SHORT_FILTER_OPTION = "-F";
const OPTION_VALUE = "=";
const END_OF_OPTIONS = "--";
/** The package names the filters of a turbo call select; undefined for every package. */
export function turboFilteredPackages(words: readonly string[]): readonly string[] | undefined {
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
  return plainPackageNames(filters);
}
