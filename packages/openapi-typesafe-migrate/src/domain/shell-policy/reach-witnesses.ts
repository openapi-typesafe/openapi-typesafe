import type { CommandScope } from "../shell-invocations/command-scopes.js";
import type { SetEvent } from "./variable-events.js";

/**
 * The sets of one name by the shell they run in, and by the classes of their values
 * (value-classes.ts), as sorted lists of their indices, so that a use finds the sets between two
 * indices in its own shells by binary search: O(depth × log N) a use, not O(N).
 *
 * A use that many sets reach (`[ -n "$C" ] && PATH=./d1:$PATH` many times before it) reads
 * witnesses only: the first and last set of each of its shells, and the first set of each class.
 * The readers of a value decide by these classes only (an open value, an old flag, a PATH folder
 * that may hold the generator), so the witnesses give each decision that all the sets give, and
 * the step names the set found. Without classes every set is read.
 */

/** The classes of the value at an offset of a name's sets, as bits (value-classes.ts). */
export type SetClassOf = (name: string, value: number) => number;

/** Up to this many sets a use reads them all, in the order of the text. */
const WITNESS_LIMIT = 16;
/** The number of class bits (value-classes.ts). */
export const CLASS_BITS = 5;

/** How many entries of a sorted list are below `value`. */
export function countBelow(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) < value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** The sets of one shell: their indices, and those of each class. */
interface ShellGroup {
  readonly indices: number[];
  readonly byClass: number[][];
}

/** One shell's sets between two indices. */
interface GroupRange {
  readonly group: ShellGroup;
  readonly low: number;
  readonly high: number;
}

/** The sets of one name grouped by shell and class. */
export class ShellGroups {
  private readonly groups = new Map<CommandScope, ShellGroup>();
  private readonly isClassed: boolean;

  constructor(
    sets: readonly SetEvent[],
    keyOf: (scope: CommandScope) => CommandScope,
    classOf: SetClassOf | undefined,
  ) {
    this.isClassed = classOf !== undefined;
    sets.forEach((set, index) => {
      const key = keyOf(set.scope);
      const group = this.groups.get(key) ?? newGroup();
      this.groups.set(key, group);
      group.indices.push(index);
      const mask = classOf === undefined ? 0 : classesOf(set, classOf);
      group.byClass.forEach((list, bit) => {
        if ((mask & (1 << bit)) !== 0) {
          list.push(index);
        }
      });
    });
  }

  /** The indices of the sets in `[first, last)` of the shells `keys` that a use reads, sorted. */
  between(keys: Iterable<CommandScope>, first: number, last: number): number[] {
    const ranges: GroupRange[] = [];
    let total = 0;
    for (const key of keys) {
      const group = this.groups.get(key);
      const low = group === undefined ? 0 : countBelow(group.indices, first);
      const high = group === undefined ? 0 : countBelow(group.indices, last);
      if (group !== undefined && high > low) {
        ranges.push({ group, low, high });
        total += high - low;
      }
    }
    const found =
      total <= WITNESS_LIMIT || !this.isClassed
        ? ranges.flatMap(({ group, low, high }) => group.indices.slice(low, high))
        : ranges.flatMap((range) => witnessesOf(range, first, last));
    return [...new Set(found)].sort((left, right) => left - right);
  }
}

const newGroup = (): ShellGroup => ({
  indices: [],
  byClass: Array.from({ length: CLASS_BITS }, () => []),
});

/** The classes of a set: those of each value it may give. */
function classesOf(set: SetEvent, classOf: SetClassOf): number {
  let mask = 0;
  for (const value of set.values) {
    mask |= classOf(set.name, value);
  }
  return mask;
}

/** The first and last set of a shell's range, and its first set of each class. */
function witnessesOf({ group, low, high }: GroupRange, first: number, last: number): number[] {
  const found = [group.indices[low], group.indices[high - 1]];
  for (const list of group.byClass) {
    const at = list[countBelow(list, first)];
    if (at !== undefined && at < last) {
      found.push(at);
    }
  }
  return found.filter((index): index is number => index !== undefined);
}
