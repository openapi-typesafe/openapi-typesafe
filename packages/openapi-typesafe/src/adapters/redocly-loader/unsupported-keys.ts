import { ERROR_CODES, OpenAPITypesafeError } from "../../domain/errors.js";
import { redactLocationSecrets } from "../../domain/url-secrets.js";

/**
 * Keys Redocly 1.34 cannot walk in a value it has no type for (an `x-` key, an example, a field
 * OpenAPI does not define). It looks up the type of every key with `type.properties[key]`, which
 * finds inherited `Object.prototype` members in the types it makes for such values; it then calls
 * a found function with no `this`, and these methods throw a `TypeError` for that. The types of
 * all other nodes are ours and have no such members (`node-types.ts`). `toString` does not throw.
 */
const UNSUPPORTED_KEYS: ReadonlySet<string> = new Set([
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "valueOf",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

/**
 * `constructor` finds `Object`, which returns the value it is called with. Redocly then takes the
 * value for a node type when it has a string `name`, and fails reading the type's fields. Any
 * other `constructor` key loads.
 */
const CONSTRUCTOR_KEY = "constructor";

/** Whether Redocly fails on a key of a node whose type has these properties. */
export function isUnsupportedKey(properties: object, key: string, value: unknown): boolean {
  if (Object.hasOwn(properties, key) || !(key in properties)) {
    return false;
  }
  const name = (value as { name?: unknown } | null | undefined)?.name;
  return (
    UNSUPPORTED_KEYS.has(key) ||
    (key === CONSTRUCTOR_KEY && typeof value === "object" && typeof name === "string")
  );
}

/** Enough found keys in the message to act on; `details.keys` has all of them. */
const KEYS_IN_MESSAGE = 5;

/** A parsed document and where it was loaded from. */
export interface LoadedDocument {
  readonly source: string;
  readonly parsed: unknown;
}

/** An unsupported key: its JSON pointer and the document that has it. */
export interface UnsupportedKey {
  readonly key: string;
  readonly pointer: string;
  readonly source: string;
}

/** The key as the error shows it: its document is a location, hidden as one URL. */
function shownKey(found: UnsupportedKey): UnsupportedKey {
  return { key: found.key, pointer: found.pointer, source: redactLocationSecrets(found.source) };
}

function describeKey(found: UnsupportedKey): string {
  return `"${found.key}" at ${found.pointer} in ${found.source}`;
}

/** The typed error for the keys the schema loader cannot walk. */
export function unsupportedKeysError(keys: readonly UnsupportedKey[]): OpenAPITypesafeError {
  const shown = keys.map(shownKey);
  const listed = shown.slice(0, KEYS_IN_MESSAGE).map(describeKey);
  const more = keys.length > KEYS_IN_MESSAGE ? ` and ${keys.length - KEYS_IN_MESSAGE} more` : "";
  return new OpenAPITypesafeError({
    code: ERROR_CODES.SCHEMA_KEY_UNSUPPORTED,
    message:
      "The schema loader (Redocly 1.x) cannot read a key named like a built-in object method " +
      `here. Rename it: ${listed.join(", ")}${more}.`,
    details: { keys: shown },
  });
}
