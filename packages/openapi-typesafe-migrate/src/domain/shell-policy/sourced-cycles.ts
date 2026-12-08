import { OPEN, type Summary } from "./shell-effects.js";

/**
 * What the files of a cycle of sources leave (`a.sh` sources `b.sh`, which sources `a.sh` back
 * behind a guard). bash runs the cycle only as deep as its guards let it, so each source in the
 * cycle leaves what the file it reads leaves at some depth. The files are read in rounds: first
 * with each source in the cycle leaving nothing, then with what the round before found, until a
 * round finds what the one before did. Each round carries a value one source further along the
 * cycle; a cycle that has not settled after MAX_CYCLE_ROUNDS is open, as a value that grows each
 * time round (`F="$F -x"`) never settles.
 */

/**
 * The most rounds a cycle is read in. Real cycles are include guards between two or three
 * files, which settle in as many rounds; the bound keeps a ring of thousands of files that pass
 * names round linear in its size.
 */
const MAX_CYCLE_ROUNDS = 8;
/** What a source leaves before its file is read: nothing, so every name keeps its value. */
const NOTHING_LEFT: Summary = { effect: new Map() };
const OPEN_KEY = "\u0000open";

/** What each file of a cycle of `size` files leaves, by `round`, which reads them all once. */
export function cycleSummaries(
  size: number,
  round: (summaries: readonly Summary[]) => Summary[],
): Summary[] {
  let summaries: Summary[] = Array.from({ length: size }, () => NOTHING_LEFT);
  let keys = summaries.map(summaryKey);
  for (let count = 0; count < MAX_CYCLE_ROUNDS; count += 1) {
    const next = round(summaries);
    const nextKeys = next.map(summaryKey);
    if (nextKeys.every((key, index) => key === keys[index])) {
      return next;
    }
    summaries = next;
    keys = nextKeys;
  }
  return summaries.map(() => OPEN);
}

/** What a summary leaves as one text: each name, whether it is whole, and its value texts. */
function summaryKey({ effect }: Summary): string {
  if (effect === undefined) {
    return OPEN_KEY;
  }
  const names = [...effect.keys()].sort();
  return JSON.stringify(
    names.map((name) => {
      const left = effect.get(name);
      const values = left?.values === undefined ? OPEN_KEY : [...left.values].sort();
      return [name, left?.isWhole === true, values];
    }),
  );
}
