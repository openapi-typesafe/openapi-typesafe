import { lastSegment, type MakeChain, type MakeSegment, previousOf } from "./make-chains.js";
import { hasWords, type MakeReading } from "./make-programs.js";

/**
 * Values that a later `+=` replaces for certain. When an assignment makes one value, the next
 * `+=` makes one value from it, and make keeps only the longer one, the longer one holds every
 * part of the shorter one: its reading reads them all, in the command make runs. Reading each
 * shorter value too would read the parts before it again at each `+=`, so the work of many
 * `+=` to one variable would grow with their square.
 */

/** The values that the assignments of a Makefile make and a later `+=` replaces for certain. */
export function supersededValues(reading: MakeReading): ReadonlySet<MakeChain> {
  const superseded = new Set<MakeChain>();
  reading.assignments.forEach((assignment, index) => {
    const [only, ...others] = reading.values.ending(index);
    const previous = only === undefined || others.length > 0 ? undefined : previousOf(only);
    if (previous !== undefined && isOnlyEnding(reading, previous)) {
      const finals = reading.values.final(assignment.name);
      if (!finals.includes(previous)) {
        superseded.add(previous);
      }
    }
  });
  return superseded;
}

/** Whether `chain` is the one value that the assignment whose text ends it makes. */
function isOnlyEnding(reading: MakeReading, chain: MakeChain): boolean {
  const last = lastSegment(chain);
  const endings = last?.kind === "piece" ? reading.values.ending(last.index) : [];
  return endings.length === 1 && endings[0] === chain;
}

/** The first part with words of a value, or undefined when no part has words. */
export type FirstWords = (chain: MakeChain) => MakeSegment | undefined;

/**
 * The first part with words of each value, without listing its parts: for a value that `+=`
 * makes, that of the value before it, else its own text. Each value is looked at once.
 */
export function firstWordsOf(reading: MakeReading): FirstWords {
  const known = new Map<MakeChain, MakeSegment | undefined>();
  const hasOwnWords = (segment: MakeSegment | undefined): segment is MakeSegment =>
    segment !== undefined && hasWords(segment, reading.pieces);
  return (chain) => {
    const pending: MakeChain[] = [];
    let at: MakeChain | undefined = chain;
    for (; at !== undefined && !known.has(at); at = previousOf(at)) {
      pending.push(at);
    }
    let found = at === undefined ? undefined : known.get(at);
    for (const one of pending.reverse()) {
      const own = previousOf(one) === undefined ? one.segments : [lastSegment(one)];
      found ??= own.find(hasOwnWords);
      known.set(one, found);
    }
    return found;
  };
}

/** The first part with words before the last part of a value. */
export function firstWordsBefore(
  firstWords: FirstWords,
  chain: MakeChain,
): MakeSegment | undefined {
  const previous = previousOf(chain);
  if (previous !== undefined) {
    return firstWords(previous);
  }
  return firstWords({ segments: chain.segments.slice(0, -1), isProtected: chain.isProtected });
}
