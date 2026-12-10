/** A value that a justfile gives a name: an assignment or a parameter default. */
export interface NamedValue {
  readonly name: string;
  readonly value: string;
}

const BLANK = " ";

/**
 * The values of each name, joined with a blank, as a trim of the joined text after each value:
 * the first keeps no blanks at its ends, a later one keeps the blanks before it, and a blank value
 * adds nothing. Each name's values are joined once (round 21): many recipes with a parameter of
 * one name (`f="g1.sh"`, `f="g2.sh"`, …) made a join of the growing text at each, square work.
 */
export function joinedValues(named: readonly NamedValue[]): Map<string, string> {
  const values = new Map<string, string[]>();
  for (const { name, value } of named) {
    const list = values.get(name) ?? [];
    const piece = list.length === 0 ? value.trim() : value.trimEnd();
    if (piece !== "") {
      list.push(piece);
    }
    values.set(name, list);
  }
  return new Map([...values].map(([name, list]) => [name, list.join(BLANK)]));
}

/** The last of `starts` (sorted) at or before `offset`, by binary search; -1 for none. */
export function lastStartAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if ((starts[middle] as number) <= offset) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * The values the lines of a recipe see (twenty-fourth review): its own parameters, which shadow
 * the values the file assigns their names; a parameter of another recipe is not set there.
 */
export const scopedValues = (
  assigned: ReadonlyMap<string, string>,
  parameters: readonly NamedValue[],
): Map<string, string> =>
  new Map([...assigned, ...parameters.map(({ name, value }) => [name, value] as const)]);
