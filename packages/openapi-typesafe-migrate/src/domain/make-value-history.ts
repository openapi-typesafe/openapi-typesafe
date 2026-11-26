import {
  type MakeAlternatives,
  type MakeState,
  UNSET_CHAIN,
  UNSET_VALUE,
  uniqueChains,
} from "./make-chains.js";
import type { MakeConditional } from "./make-lines.js";
import { NO_WORK_METER, type WorkMeter } from "./work-meter.js";

/**
 * The values of a Makefile's variables at each place make reads, kept as a history: each
 * variable keeps the list of the values it gets, in the order make reads the lines, and the
 * value at a place is the last one before it. A copy of every variable's value at every
 * assignment would take memory that grows with the square of the file, and a Makefile of
 * 20,000 assignments ran out of memory so.
 *
 * Places are counted in make's order (`moment`). A conditional block (`ifeq … else … endif`)
 * reads each branch from the values before it, and its end merges the values of each branch.
 * An `include` of a file the tool cannot read may set any variable: it adds "a value from
 * outside" to the value of every variable. It is kept as one moment of the branch it is in, so a
 * variable whose last value is older takes it, while a later branch of the same block does not.
 */

/** A value a variable gets, and the moment it gets it. */
interface Entry {
  readonly moment: number;
  readonly values: MakeAlternatives;
}

/** A branch of a conditional block, inside the branch around the block (none for the file). */
interface Branch {
  readonly parent: Branch | undefined;
  /** The moments of the includes the tool cannot read, in this branch, in order. */
  readonly includes: number[];
}

/** Where a branch ended, so its values can be read when its block ends. */
interface BranchEnd {
  readonly moment: number;
  readonly branch: Branch;
}

/** A conditional block that make is reading. */
interface Frame {
  readonly startMoment: number;
  readonly outer: Branch;
  readonly ends: BranchEnd[];
  /** The variables some branch sets, so only they are merged at the end. */
  readonly touched: Set<string>;
  hasElse: boolean;
  hasInclude: boolean;
}

/** A place make reads: a moment in a branch. */
export interface MakePlace {
  readonly moment: number;
  readonly branch: Branch;
}

/** A sorted list to search, how to read each item's key, and the meter of the search steps. */
interface SortedSearch<T> {
  readonly items: readonly T[];
  readonly keyOf: (item: T) => number;
  readonly meter: WorkMeter;
}

/** The index of the last item of a sorted list that is below `limit`, or -1. */
function lastBelow<T>({ items, keyOf, meter }: SortedSearch<T>, limit: number): number {
  let low = 0;
  let high = items.length;
  meter.add(1);
  while (low < high) {
    meter.add(1);
    const middle = (low + high) >>> 1;
    if (keyOf(items[middle] as T) < limit) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

const momentOf = (entry: Entry): number => entry.moment;

/** The moments between two places: after one, before the other. */
interface TimeSpan {
  readonly after: number;
  readonly before: number;
}
const itself = (moment: number): number => moment;

/** Whether an unread include of the branch or of a branch around it lies between two moments. */
function hasIncludeBetween(branch: Branch | undefined, place: TimeSpan, meter: WorkMeter): boolean {
  const { after, before } = place;
  for (let current = branch; current !== undefined; current = current.parent) {
    const search = { items: current.includes, keyOf: itself, meter };
    const found = current.includes[lastBelow(search, before)];
    if (found !== undefined && found > after) {
      return true;
    }
  }
  return false;
}

/** The history of the values of a Makefile's variables, as make reads its lines in order. */
export class MakeValueHistory {
  readonly #entries = new Map<string, Entry[]>();
  readonly #frames: Frame[] = [];
  readonly #meter: WorkMeter;
  #branch: Branch = { parent: undefined, includes: [] };
  #moment = 0;

  /** A history that starts with `initial`, the values the file starts with. */
  constructor(initial: MakeState, meter: WorkMeter = NO_WORK_METER) {
    this.#meter = meter;
    for (const [name, values] of initial) {
      this.#entries.set(name, [{ moment: 0, values }]);
    }
  }

  /** The place make reads now; each call is a new moment. */
  place(): MakePlace {
    this.#moment += 1;
    return { moment: this.#moment, branch: this.#branch };
  }

  /** Whether make reads the place now inside a conditional block. */
  get isConditional(): boolean {
    return this.#frames.length > 0;
  }

  /** The values of `name` at a place, before what make reads there. */
  valuesAt(name: string, { moment, branch }: MakePlace): MakeAlternatives {
    const entries = this.#entries.get(name) ?? [];
    const entry =
      entries[lastBelow({ items: entries, keyOf: momentOf, meter: this.#meter }, moment)];
    const values = entry?.values ?? UNSET_VALUE;
    const span = { after: entry?.moment ?? -1, before: moment };
    const isAfterInclude = hasIncludeBetween(branch, span, this.#meter);
    return isAfterInclude ? uniqueChains([...values, UNSET_CHAIN]) : values;
  }

  /** The values of `name` after the whole file. */
  finalValues(name: string): MakeAlternatives {
    return this.valuesAt(name, { moment: Number.POSITIVE_INFINITY, branch: this.#branch });
  }

  /** Give `name` new values from now on. */
  set(name: string, values: MakeAlternatives): void {
    this.#meter.add(1);
    const entry = { moment: this.place().moment, values };
    const entries = this.#entries.get(name);
    if (entries === undefined) {
      this.#entries.set(name, [entry]);
    } else {
      entries.push(entry);
    }
    this.#frames.at(-1)?.touched.add(name);
  }

  /** Read an include of a file the tool cannot read, which may set any variable. */
  addUnreadInclude(): void {
    this.#branch.includes.push(this.place().moment);
    const frame = this.#frames.at(-1);
    if (frame !== undefined) {
      frame.hasInclude = true;
    }
  }

  /** Read a conditional directive. */
  addConditional({ kind }: MakeConditional): void {
    if (kind === "if") {
      const outer = this.#branch;
      const startMoment = this.place().moment;
      const touched = new Set<string>();
      this.#frames.push({
        startMoment,
        outer,
        ends: [],
        touched,
        hasElse: false,
        hasInclude: false,
      });
      this.#branch = { parent: outer, includes: [] };
      return;
    }
    const frame = this.#frames.at(-1);
    if (frame === undefined) {
      return;
    }
    frame.ends.push({ moment: this.place().moment, branch: this.#branch });
    if (kind === "endif") {
      this.#close(frame);
      return;
    }
    frame.hasElse ||= kind === "else";
    this.#restore(frame);
  }

  /** Close the blocks the file leaves open, as their end would. */
  closeAll(): void {
    for (let frame = this.#frames.at(-1); frame !== undefined; frame = this.#frames.at(-1)) {
      frame.ends.push({ moment: this.place().moment, branch: this.#branch });
      this.#close(frame);
    }
  }

  /** Start the next branch of a block from the values before the block. */
  #restore(frame: Frame): void {
    const before = { moment: frame.startMoment, branch: frame.outer };
    this.#branch = { parent: frame.outer, includes: [] };
    for (const name of frame.touched) {
      this.set(name, this.valuesAt(name, before));
    }
  }

  /**
   * End a block: each variable a branch sets gets the values of every branch, and the values
   * before the block when it has no `else`. An unread include in a branch counts after the
   * block, before the merged values, so a variable every branch sets later keeps its values.
   */
  #close(frame: Frame): void {
    this.#frames.pop();
    const before = { moment: frame.startMoment, branch: frame.outer };
    const places = frame.hasElse ? frame.ends : [...frame.ends, before];
    const merged = [...frame.touched].map((name): [string, MakeAlternatives] => [
      name,
      uniqueChains(places.flatMap((place) => this.valuesAt(name, place))),
    ]);
    this.#branch = frame.outer;
    if (frame.hasInclude) {
      this.addUnreadInclude();
    }
    for (const [name, values] of merged) {
      this.set(name, values);
    }
  }
}
