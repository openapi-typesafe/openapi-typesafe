/**
 * The init of a call as the fetch client reads it (ADR-046). The client reads its own options by
 * name (`const { headers, params, ... } = init`), so a getter of a class counts, and passes the
 * other own enumerable members on to `Request`. The hooks spread the init (to add the query's
 * signal, or the headers read once), which copies own enumerable members alone: an init class
 * with `get params()` sent `?q=1` on the pages of an infinite query, which read `params` by name,
 * but not from `useQuery`, and the key held neither. Every hook now reads the init through this
 * one reader, so the key, `useQuery`, `useMutation` and every page see what the client sees.
 */
import { attempt } from "./key-read.js";

/**
 * The options the fetch client reads by name from the init of a call. A type test keeps the list
 * equal to the client's `RequestOptions`, with the `Request` option it reads but does not type.
 */
export const CLIENT_OPTION_NAMES = [
  "baseUrl",
  "fetch",
  "Request",
  "headers",
  "params",
  "parseAs",
  "querySerializer",
  "bodySerializer",
  "pathSerializer",
  "body",
  "middleware",
] as const;

/**
 * A member that reads the init's own member each time it is read, with the init as `this`, so a
 * getter over a private field works and is read when the request is made, not while rendering.
 */
function forwarded(init: object, name: PropertyKey): PropertyDescriptor {
  return {
    get: () => (init as Record<PropertyKey, unknown>)[name],
    enumerable: true,
    configurable: true,
  };
}

/** The members the client reads: the own enumerable ones, then its options found by name. */
function readMemberNames(init: object): PropertyKey[] {
  const own = Reflect.ownKeys(init).filter((name) =>
    Object.prototype.propertyIsEnumerable.call(init, name),
  );
  const options = CLIENT_OPTION_NAMES.filter((name) => !own.includes(name) && name in init);
  return [...own, ...options];
}

/**
 * The init with the members the client reads as own enumerable members, which every later
 * spread and the key keep. No value is read here: each member reads the init when it is read.
 * Anything that is no object, or an object whose members cannot be listed (a revoked Proxy), is
 * returned as it is, for the request to report.
 */
export function readInit<Init>(init: Init): Init {
  if (typeof init !== "object" || init === null) {
    return init;
  }
  const names = attempt(() => readMemberNames(init));
  if (names === undefined) {
    return init;
  }
  const members = Object.fromEntries(names.map((name) => [name, forwarded(init, name)]));
  return Object.defineProperties({}, members) as Init;
}
