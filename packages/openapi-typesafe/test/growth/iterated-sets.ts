/**
 * The entries a run reads out of sets by iterating them. The block counter
 * (`test/support/executed-blocks.ts`) does not see a spread or `Array.from` of a set, which are
 * native: `[...required].includes(key)` once per property reads the whole set each time. This count
 * adds every entry a set's iterator (`[Symbol.iterator]`, `values`, `keys`, `entries`) yields and
 * every call `forEach` makes during the run.
 */

const ITERATOR_METHODS = ["values", "keys", "entries"] as const;

type SetMethods = Record<string | symbol, (...args: unknown[]) => unknown>;

/** The iterator, counting each entry it yields. */
function countingIterator(
  iterator: Iterator<unknown>,
  count: () => void,
): IterableIterator<unknown> {
  return {
    next() {
      const result = iterator.next();
      if (result.done !== true) {
        count();
      }
      return result;
    },
    [Symbol.iterator]() {
      return this;
    },
  };
}

/**
 * Runs `work` with the iteration of every set counted, and returns the entries read. The methods
 * of `Set.prototype` are restored after the run, also when it fails.
 */
export async function iteratedSetEntries(work: () => Promise<unknown>): Promise<number> {
  const prototype = Set.prototype as unknown as SetMethods;
  const names = [...ITERATOR_METHODS, Symbol.iterator, "forEach"] as const;
  const originals = new Map(names.map((name) => [name, prototype[name]]));
  let entries = 0;
  const count = () => {
    entries += 1;
  };
  for (const name of [...ITERATOR_METHODS, Symbol.iterator] as const) {
    const original = originals.get(name) as (...args: unknown[]) => Iterator<unknown>;
    prototype[name] = function counted(this: Set<unknown>): unknown {
      return countingIterator(original.call(this), count);
    };
  }
  const forEach = originals.get("forEach") as (...args: unknown[]) => unknown;
  prototype.forEach = function counted(this: Set<unknown>, ...args: unknown[]): unknown {
    const [callback, thisArg] = args as [(...values: unknown[]) => void, unknown];
    return forEach.call(this, (...values: unknown[]) => {
      count();
      callback.apply(thisArg, values);
    });
  };
  try {
    await work();
  } finally {
    for (const [name, original] of originals) {
      prototype[name] = original;
    }
  }
  return entries;
}
