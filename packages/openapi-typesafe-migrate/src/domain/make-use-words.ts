import { isDeferredAt, lookupKeyAt, type MakeReading, namesKeyAt } from "./make-programs.js";
import type { MakeWordVariables } from "./make-variables.js";

/**
 * The variables make reads where it pastes a value at a use (ADR-048, sixteenth review): a
 * reference in the value of a recursive assignment is expanded where the value is used, not
 * where it is set. With `Q = $(P) a.yaml -it` and `a: P = npx openapi-typescript`, the recipe
 * of `a` pastes that P into Q, and the recipe of `b` the file's P. Uses that read the same
 * values of every variable set for some targets share one reading, so a value is read once for
 * all of them, not once per recipe.
 */

/** The variables of one reading of the file, and its key. */
export interface UseReading {
  readonly key: string;
  readonly words: MakeWordVariables;
}

/** The variables of a use at `use`: a reference in a recursive value reads them there. */
function wordsAt(reading: MakeReading, root: MakeWordVariables, use: number): MakeWordVariables {
  const placeOf = (offset: number): number => (isDeferredAt(reading, offset) ? use : offset);
  return {
    ...root,
    valueAt: (written, offset) => root.valueAt(written, placeOf(offset)),
    valuesAt: (written, offset) => root.valuesAt(written, placeOf(offset)),
  };
}

/** The reading of each use by its offset in the joined text, read once per key (above). */
export function useReadings(
  reading: MakeReading,
  root: MakeWordVariables,
): (use: number) => UseReading {
  const targeted = [
    ...new Set(reading.assignments.flatMap(({ name, targets }) => (targets ? [name] : []))),
  ];
  const byKey = new Map<string, UseReading>();
  const byPlace = new Map<string, UseReading>();
  return (use) => {
    const place = lookupKeyAt(reading, use);
    const known = byPlace.get(place);
    if (known !== undefined) {
      return known;
    }
    const key = namesKeyAt(reading, use, targeted);
    const found = byKey.get(key) ?? { key, words: wordsAt(reading, root, use) };
    byKey.set(key, found);
    byPlace.set(place, found);
    return found;
  };
}
