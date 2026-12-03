/**
 * The places in a Source that name variables without spelling their names: a list of names by
 * a prefix (`${!GEN_@}`, `${!GEN_*}`, `compgen -v GEN_`), which an indirect `${!v}` or an
 * `eval` then reads, or a dump of every variable (`set`, `declare -p`, `env`), whose text a
 * filter may pass to a shell. Each counts as a place of every variable whose name starts with
 * its prefix, so such a variable is never proven safe by its spelled places alone. A `compgen`
 * counts at its first argument, which no safe use covers, not at its name, which reads as a
 * call; a dump is a program word too, so it names every variable wherever it stands.
 */

/** A list of the names that start with a prefix, by indirect expansion: `${!GEN_@}`. */
const INDIRECT_PREFIX_RE = /\$\{!([A-Za-z_]\w*)[@*]\}/g;
/** A `compgen` command, up to the end of its command: its words say what it lists. */
const COMPGEN_RE = /\bcompgen([ \t]+)([^\n;&|)]*)/g;
/** A command alone that prints every variable with its value (`set`, `declare -p`, `env`). */
const DUMP_RE =
  /(?:^|[\s;&|(])(?:set|env|printenv|(?:declare|typeset|export)(?:[ \t]+-p)?)[ \t]*(?=$|[;&|)])/m;
const BLANKS_RE = /[ \t]+/;
const QUOTES_RE = /["']/g;
const NAME_RE = /^[A-Za-z_]\w*$/;
const OPTION = "-";
const VARIABLES_OPTION = "-v";
const ACTION_OPTION = "-A";
const VARIABLE_ACTION = "variable";
const EVERY_NAME = "";

/**
 * The prefix of the variable names that a `compgen` lists, none for one that lists no
 * variables. A prefix that is not a plain name (`"$p"`) may be any, so it stands for every name.
 */
function compgenPrefix(text: string): string | undefined {
  const words = text.trim().split(BLANKS_RE).filter(Boolean);
  const actions = words.flatMap((word, index) =>
    word === ACTION_OPTION ? [words[index + 1] ?? ""] : [],
  );
  if (!words.includes(VARIABLES_OPTION) && !actions.includes(VARIABLE_ACTION)) {
    return undefined;
  }
  const operands = words.filter(
    (word, index) => !word.startsWith(OPTION) && words[index - 1] !== ACTION_OPTION,
  );
  const prefix = (operands.at(-1) ?? EVERY_NAME).replace(QUOTES_RE, "");
  return NAME_RE.test(prefix) ? prefix : EVERY_NAME;
}

/** The places of each prefix that some text lists the variable names of. */
function prefixPlaces(source: string): Map<string, number[]> {
  const places = new Map<string, number[]>();
  const add = (prefix: string, place: number): void => {
    const list = places.get(prefix) ?? [];
    list.push(place);
    places.set(prefix, list);
  };
  for (const match of source.matchAll(INDIRECT_PREFIX_RE)) {
    add(match[1] ?? EVERY_NAME, match.index);
  }
  for (const match of source.matchAll(COMPGEN_RE)) {
    const prefix = compgenPrefix(match[2] ?? "");
    if (prefix !== undefined) {
      add(prefix, match.index + match[0].length - (match[2] ?? "").length);
    }
  }
  return places;
}

/**
 * The names of `names` that some place not proven safe (`isUnsafe`) lists by a prefix of the
 * name, or all of them when the Source dumps every variable. Each prefix is decided once and
 * each name looks up its own prefixes, so the work grows with the places and the names'
 * lengths, not with their product.
 */
export function enumeratedNames(
  source: string,
  names: ReadonlySet<string>,
  isUnsafe: (place: number) => boolean,
): Set<string> {
  if (DUMP_RE.test(source)) {
    return new Set(names);
  }
  const unsafePrefixes = new Set<string>();
  for (const [prefix, places] of prefixPlaces(source)) {
    if (places.some(isUnsafe)) {
      unsafePrefixes.add(prefix);
    }
  }
  const found = new Set<string>();
  for (const name of unsafePrefixes.size === 0 ? [] : names) {
    for (let length = 0; length <= name.length; length++) {
      if (unsafePrefixes.has(name.slice(0, length))) {
        found.add(name);
        break;
      }
    }
  }
  return found;
}
