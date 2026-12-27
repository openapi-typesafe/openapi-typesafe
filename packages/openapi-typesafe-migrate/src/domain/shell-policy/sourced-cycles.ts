import { effectHashes, hashKey } from "./effect-hashes.js";
import type { LeftName } from "./prior-names.js";
import { OPEN, type Summary } from "./shell-effects.js";

/**
 * What the files of a cycle of sources leave (`a.sh` sources `b.sh`, which sources `a.sh` back
 * behind a guard). bash runs the cycle only as deep as its guards let it, so each source in the
 * cycle leaves what the file it reads leaves at some depth. The files are read to a fixpoint
 * (ADR-048, sixteenth review): first with each source in the cycle leaving nothing, then each
 * file again when a file it sources leaves something new, until none does. A ring of n files
 * whose guards pass a value round settles after each file is read a few times, with no bound
 * on the size of the ring; each read keeps the names of the files the ring reaches, so a ring
 * of n files that each set a name of its own holds n names per file (include guards between two
 * or three files hold a few). A value that grows each time round (`F="$F -x"`) never settles: a
 * file whose summary changes more often than the cycle has files is open, and so is the cycle,
 * which gives a step wherever its names are used, never a rename.
 */

/** What a source leaves before its file is read: nothing, so every name keeps its value. */
const NOTHING_LEFT: Summary = { effect: new Map() };
const OPEN_KEY = "\u0000open";

/** The files of one cycle: how many, which sources each, and how to read one. */
export interface CycleFiles {
  readonly size: number;
  /** The files of the cycle that source the file at `index`. */
  readonly sourcersOf: (index: number) => readonly number[];
  /** What the file at `index` leaves when the files it sources leave `summaries`. */
  readonly read: (index: number, summaries: readonly Summary[]) => Summary;
}

/** What each file of a cycle leaves, read to a fixpoint (above). */
export function cycleSummaries(files: CycleFiles): Summary[] {
  const summaries: Summary[] = Array.from({ length: files.size }, () => NOTHING_LEFT);
  const keys = summaries.map(summaryKey);
  const changes = new Array<number>(files.size).fill(0);
  const queue = Array.from({ length: files.size }, (_, index) => index);
  const isQueued = new Array<boolean>(files.size).fill(true);
  for (let head = 0; head < queue.length; head += 1) {
    const next = queue[head] as number;
    isQueued[next] = false;
    const summary = files.read(next, summaries);
    const key = summaryKey(summary);
    if (key === keys[next] && isSameSummary(summary, summaries[next] as Summary)) {
      continue;
    }
    changes[next] = (changes[next] ?? 0) + 1;
    if ((changes[next] ?? 0) > files.size) {
      return summaries.map(() => OPEN);
    }
    summaries[next] = summary;
    keys[next] = key;
    for (const sourcer of files.sourcersOf(next).filter((index) => !isQueued[index])) {
      isQueued[sourcer] = true;
      queue.push(sourcer);
    }
  }
  return summaries;
}

/**
 * What a summary leaves as one key: the hash of its names (effect-hashes.ts), which a layer works
 * out from its own names, so a file over a long chain or ring costs what it sets itself.
 */
function summaryKey({ effect }: Summary): string {
  return effect === undefined ? OPEN_KEY : hashKey(effectHashes(effect).asIs);
}

/** Whether two names leave the same: whole or not, and the same values in any order. */
function isSameName(one: LeftName | undefined, other: LeftName | undefined): boolean {
  if (one === undefined || other === undefined) {
    return one === other;
  }
  if (
    one.isWhole !== other.isWhole ||
    (one.values === undefined) !== (other.values === undefined)
  ) {
    return false;
  }
  const values = new Set(one.values ?? []);
  const others = new Set(other.values ?? []);
  return values.size === others.size && [...values].every((value) => others.has(value));
}

/**
 * Whether two summaries with equal hashes leave the same names (ADR-048, eighteenth review): the
 * fixpoint rests on the names themselves, never on a hash alone.
 */
function isSameSummary(one: Summary, other: Summary): boolean {
  if (one.effect === undefined || other.effect === undefined) {
    return one.effect === other.effect;
  }
  const names = new Set([...one.effect.keys(), ...other.effect.keys()]);
  const { effect: left } = one;
  const { effect: right } = other;
  return [...names].every((name) => isSameName(left.get(name), right.get(name)));
}
