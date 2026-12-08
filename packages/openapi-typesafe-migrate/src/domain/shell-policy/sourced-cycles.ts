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
    if (key === keys[next]) {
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
