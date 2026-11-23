/**
 * Growth guards (the regression rule): a step that reads its input once per item is linear; one
 * that rereads a list for each item of another list is quadratic, and on a large document that
 * costs seconds (Graph beta went from 10 s to 18 s CPU in one release and nobody noticed). Wall
 * clock time is noisy on CI, so the guards count reads instead: a proxy counts every property
 * read and key listing of the input, which is deterministic for a given input.
 */

/** The input as the unit under test reads it, and the reads it has made so far. */
export interface CountedInput<T> {
  readonly value: T;
  readonly reads: () => number;
}

/** Whether the unit may change its input: the discriminator scan patches the document. */
export interface CountingOptions {
  readonly isWritable: boolean;
}

/** A unit that must only read its input fails at its first change of it. */
const READ_ONLY_TRAPS: ProxyHandler<object> = {
  set: (_, key) => rejectChange(key),
  defineProperty: (_, key) => rejectChange(key),
  deleteProperty: (_, key) => rejectChange(key),
};

function rejectChange(key: string | symbol): never {
  throw new TypeError(`The unit changed its input at ${String(key)}`);
}

/**
 * Wrap `input` so that every read of it, and of every object in it, is counted. A read-only
 * input also proves that the unit never changes it, which an index of it relies on.
 */
export function countingReads<T extends object>(
  input: T,
  { isWritable }: CountingOptions = { isWritable: false },
): CountedInput<T> {
  let reads = 0;
  // One proxy per object, so identity checks and WeakMap keys of the unit still hold.
  const proxies = new WeakMap<object, object>();
  const wrap = (target: object): object => {
    const known = proxies.get(target);
    if (known !== undefined) {
      return known;
    }
    const proxy = new Proxy(target, {
      ...(isWritable ? {} : READ_ONLY_TRAPS),
      get(object, key, receiver) {
        reads += 1;
        const child: unknown = Reflect.get(object, key, receiver);
        return typeof child === "object" && child !== null ? wrap(child) : child;
      },
      ownKeys(object) {
        reads += 1;
        return Reflect.ownKeys(object);
      },
    });
    proxies.set(target, proxy);
    return proxy;
  };
  return { value: wrap(input) as T, reads: () => reads };
}

/** The size of the small input; the large one is {@link GROWTH_FACTOR} times larger. */
export const SMALL_SIZE = 100;
export const GROWTH_FACTOR = 4;
/**
 * The largest allowed ratio of reads between the two sizes. A linear step reads about
 * `GROWTH_FACTOR` times more (4), a quadratic one `GROWTH_FACTOR ** 2` times more (16); the
 * margin leaves room for fixed costs and `n log n` steps.
 */
export const LINEAR_GROWTH_LIMIT = 6;

/** How much more the large input costs than the small one, by the given cost of one run. */
export function growthRatio(costAt: (size: number) => number): number {
  return costAt(SMALL_SIZE * GROWTH_FACTOR) / costAt(SMALL_SIZE);
}
