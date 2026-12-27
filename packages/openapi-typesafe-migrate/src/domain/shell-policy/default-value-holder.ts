/**
 * The variable that a default of a parameter expansion gives its value to (round 27): `: "${G:=
 * openapi-typescript}"` and `${G=…}` set G to it, `${G:-…}` and `${G-…}` expand to it, so the
 * readers of `$G` get it. An alternative (`${G:+…}`) expands to it where G is set, but it is no
 * value of G, so it has a holder of its own (`G+`, alternativeHolder) that only the commands
 * expanding that alternative read. Inside an assignment
 * (`H=${G:-openapi-typescript}`) the value is H's. A rename in such a text is decided with the
 * readers of that variable (value-readers.ts), so a reader that keeps old flags, also the
 * command whose program the expansion is (`${G:-openapi-typescript} a.yaml -it`), keeps it too.
 */

import { lastAtMost, offsetsInSpan } from "../source/span-cover.js";

const EXPANSION_OPEN = "${";
const EXPANSION_CLOSE = "}";
/**
 * A name and a default or alternative operator where an expansion's text starts. It is sticky,
 * so each use sets `lastIndex` to that start first and the match reads no further than it needs.
 */
const DEFAULT_START_RE = /([A-Za-z_]\w*):?([-=+])/y;
const ALTERNATIVE = "+";

/** The holder of the text of an alternative of a variable (`${G:+…}`): `G+`, no variable. */
export const alternativeHolder = (name: string): string => `${name}${ALTERNATIVE}`;

/** The holder that an expansion of `name` with `operator` gives its text (above). */
export const expansionHolder = (name: string, operator: string | undefined): string =>
  operator === ALTERNATIVE ? alternativeHolder(name) : name;
/** An assignment right before an expansion, quoted or not (`H=`, `H="`). */
const ASSIGNMENT_BEFORE_RE = /(?:^|[\s;&|(])([A-Za-z_]\w*)="?$/;
/** How far back an assignment is looked for before an expansion: one name and its `=`. */
const ASSIGNMENT_LOOKBACK = 80;

/** The offsets of each place of `part` in `text`, in order, found in one pass. */
function placesOf(text: string, part: string): number[] {
  const places: number[] = [];
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length)) {
    places.push(at);
  }
  return places;
}

/**
 * The variable whose value a default at an offset of `text` is, if it is in one (above). The
 * expansions and their closes are found once, so each question is answered in log time: a
 * search back from each rename to the last `${` made a text of many renames square (round 29).
 */
export function defaultValueHolders(text: string): (offset: number) => string | undefined {
  const opens = placesOf(text, EXPANSION_OPEN);
  const isClosed = offsetsInSpan(placesOf(text, EXPANSION_CLOSE));
  return (offset) => {
    const open = opens[lastAtMost(opens, offset)];
    const inside = (open ?? 0) + EXPANSION_OPEN.length;
    if (open === undefined || open > offset || isClosed({ start: inside, end: offset - 1 })) {
      return undefined;
    }
    DEFAULT_START_RE.lastIndex = inside;
    const [whole, name, operator] = DEFAULT_START_RE.exec(text) ?? [];
    if (whole === undefined || name === undefined || inside + whole.length > offset) {
      return undefined;
    }
    const before = text.slice(Math.max(0, open - ASSIGNMENT_LOOKBACK), open);
    return ASSIGNMENT_BEFORE_RE.exec(before)?.[1] ?? expansionHolder(name, operator);
  };
}
