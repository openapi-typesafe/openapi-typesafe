/**
 * Reads of an input, counted by a proxy. The growth tests count the blocks of the sources a run
 * executes (`test/support/executed-blocks.ts`), which does not see work inside native built-ins:
 * `Array.prototype.includes` on a list, or a spread that copies one. A built-in that reads a
 * proxied list reads it through the proxy, so these reads show that work where a test needs it.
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
