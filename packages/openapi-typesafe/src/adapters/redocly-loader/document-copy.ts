/**
 * The copy of a document the caller passed as an object. Redocly's bundle and the discriminator
 * scan write into the document they read, and the caller's object must not change: a second run
 * would read what the first one wrote.
 */

/** What `Object.prototype.toString` gives for an object that has no built-in kind (`Date`). */
const ORDINARY_OBJECT_TAG = "[object Object]";

/** The one inherited member that says what an object is, not what it holds. */
const CONSTRUCTOR_KEY = "constructor";

/**
 * Whether an object with a tag of its own holds keys all the same: an instance of a class with a
 * `Symbol.toStringTag`, or a module namespace. A `Map` or a `URL` has a tag and no keys.
 */
function isTaggedNode(value: object): boolean {
  return Symbol.toStringTag in value && !ArrayBuffer.isView(value) && Object.keys(value).length > 0;
}

/**
 * Whether a value is an array or an object made of keys. A function, a `Date` or a `Map`, as an
 * `x-` key may hold one, is no part of a document; nothing writes into it, and it stays as it is.
 */
function isNode(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    Array.isArray(value) ||
    Object.prototype.toString.call(value) === ORDINARY_OBJECT_TAG ||
    isTaggedNode(value)
  );
}

/** The members an object inherits, but for those every object has. */
function inheritedKeys(node: object): PropertyKey[] {
  const keys: PropertyKey[] = [];
  let holder: object | null = Object.getPrototypeOf(node);
  // The last prototype of a chain is `Object.prototype`, which another realm has its own of.
  while (holder !== null && Object.getPrototypeOf(holder) !== null) {
    keys.push(...Reflect.ownKeys(holder).filter((key) => key !== CONSTRUCTOR_KEY));
    holder = Object.getPrototypeOf(holder);
  }
  return keys;
}

/** One copy of a document, with the copy of each node it has met. */
class DocumentCopy {
  readonly #copies = new Map<object, object>();
  /** Copies whose fields are still the original's. */
  readonly #pending: Record<string, unknown>[] = [];

  /**
   * Copy a node and all below it. The walk keeps its own list: a stack of calls would overflow
   * on a document that is nested deeply.
   */
  of(value: object): object {
    const copy = this.#copyOf(value);
    for (let node = this.#pending.pop(); node !== undefined; node = this.#pending.pop()) {
      for (const key of Object.keys(node)) {
        const field = node[key];
        node[key] = isNode(field) ? this.#copyOf(field) : field;
      }
    }
    return copy;
  }

  #copyOf(node: object): object {
    const known = this.#copies.get(node);
    if (known !== undefined) {
      return known;
    }
    // A hole of a list becomes `undefined`: `map` would skip it, and leave a hole in the types.
    const copy = Array.isArray(node) ? [...node] : this.#copyOfObject(node);
    this.#copies.set(node, copy);
    this.#pending.push(copy as Record<string, unknown>);
    return copy;
  }

  /** The same keys, a `__proto__` key and symbols included, and the same prototype. */
  #copyOfObject(node: object): object {
    const copy = { ...node };
    const prototype: object | null = Object.getPrototypeOf(node);
    if (prototype !== Object.prototype) {
      Object.setPrototypeOf(copy, prototype);
    }
    for (const key of new Set([...Reflect.ownKeys(node), ...inheritedKeys(node)])) {
      if (!Object.hasOwn(copy, key)) {
        this.#forward(copy, key, node);
      }
    }
    return copy;
  }

  /**
   * A field that is not among an object's own enumerable keys (an accessor of a class, a hidden
   * field) is read from the original when it is first asked for: an accessor may read a private
   * field, which no copy has, and one that throws only throws for who reads it.
   */
  #forward(copy: object, key: PropertyKey, original: object): void {
    const set = (value: unknown): void => {
      const field = { value, writable: true, configurable: true, enumerable: false };
      Object.defineProperty(copy, key, field);
    };
    const get = (): unknown => {
      const field: unknown = Reflect.get(original, key);
      const value = typeof field === "function" ? field.bind(original) : field;
      set(isNode(value) ? this.of(value) : value);
      return Reflect.get(copy, key);
    };
    Object.defineProperty(copy, key, { get, set, configurable: true, enumerable: false });
  }
}

/**
 * Copy a document. A node used in several places is one node in the copy too, so cycles end. The
 * document itself is copied whatever it is, so no caller's object is written into.
 */
export function copyOfDocument<T extends object>(document: T): T {
  return new DocumentCopy().of(document) as T;
}
