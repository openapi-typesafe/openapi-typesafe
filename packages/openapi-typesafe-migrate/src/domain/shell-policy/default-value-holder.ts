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

const EXPANSION_OPEN = "${";
const EXPANSION_CLOSE = "}";
/** A name and a default or alternative operator at the start of an expansion's text. */
const DEFAULT_START_RE = /^([A-Za-z_]\w*):?([-=+])/;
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

/** The variable whose value a default at `offset` of `text` is, if it is in one (above). */
export function defaultValueHolder(text: string, offset: number): string | undefined {
  const open = text.lastIndexOf(EXPANSION_OPEN, offset);
  if (open === -1) {
    return undefined;
  }
  const inside = text.slice(open + EXPANSION_OPEN.length, offset);
  const [, name, operator] = DEFAULT_START_RE.exec(inside) ?? [];
  if (name === undefined || inside.includes(EXPANSION_CLOSE)) {
    return undefined;
  }
  const before = text.slice(Math.max(0, open - ASSIGNMENT_LOOKBACK), open);
  return ASSIGNMENT_BEFORE_RE.exec(before)?.[1] ?? expansionHolder(name, operator);
}
