/**
 * The copy of a document the caller passed as an object. Redocly's bundle and the discriminator
 * scan write into the document they read, and the caller's object must not change: a second run
 * would read what the first one wrote.
 */

/** What `Object.prototype.toString` gives for an object that has no built-in kind (`Date`). */
const ORDINARY_OBJECT_TAG = "[object Object]";

/**
 * Whether a value is an array or an object made of keys. A function, a `Date` or a `Map`, as an
 * `x-` key may hold one, is no part of a document; nothing writes into it, and it stays as it is.
 */
function isNode(value: unknown): value is object {
  return (
    Array.isArray(value) ||
    (typeof value === "object" &&
      value !== null &&
      Object.prototype.toString.call(value) === ORDINARY_OBJECT_TAG)
  );
}

/** A copy of one node that has the same values, a `__proto__` key and symbols included. */
function shallowCopy(node: object): object {
  if (Array.isArray(node)) {
    return node.slice();
  }
  const copy = { ...node };
  const prototype: object | null = Object.getPrototypeOf(node);
  return prototype === Object.prototype ? copy : Object.setPrototypeOf(copy, prototype);
}

/**
 * Copy a document. A node used in several places is one node in the copy too, so cycles end. The
 * walk keeps its own list: a stack of calls would overflow on a document that is nested deeply.
 */
export function copyOfDocument<T extends object>(document: T): T {
  const copies = new Map<object, object>();
  const pending: Record<string, unknown>[] = [];
  const copyOf = (value: unknown): unknown => {
    if (!isNode(value)) {
      return value;
    }
    const known = copies.get(value);
    if (known !== undefined) {
      return known;
    }
    const copy = shallowCopy(value);
    copies.set(value, copy);
    pending.push(copy as Record<string, unknown>);
    return copy;
  };
  const root = copyOf(document);
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    for (const key of Object.keys(node)) {
      node[key] = copyOf(node[key]);
    }
  }
  return root as T;
}
