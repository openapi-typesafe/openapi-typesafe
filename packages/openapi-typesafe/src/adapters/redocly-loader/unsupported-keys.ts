import { ERROR_CODES, OpenAPITypesafeError } from "../../domain/errors.js";
import { redactLocationSecrets } from "../../domain/url-secrets.js";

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

const OBJECT_MEMBERS = Object.prototype as unknown as Readonly<Record<string, unknown>>;

type Properties = Readonly<Record<string, unknown>>;

/** Whether looking up `key` in the properties of a type finds the member of `Object.prototype`. */
function isInheritedMember(properties: Properties, key: string): boolean {
  const member = OBJECT_MEMBERS[key];
  return typeof member === "function" && properties[key] === member;
}

/**
 * The keys Redocly 1.34 cannot walk in a value it has no type for (an `x-` key, an example, a field
 * OpenAPI does not define). It looks up the type of every key with `type.properties[key]`, which
 * finds inherited `Object.prototype` members in the types it makes for such values, and calls the
 * member with no `this`: `valueOf` throws a `TypeError`, `constructor` gives the value itself,
 * which Redocly takes for a node type when it has a string `name`. The types of all other nodes
 * are ours and have no such members (`node-types.ts`).
 *
 * Which of these keys fail depends on their values, so no rule here says it: the walk takes the
 * step Redocly takes (`typeOf`), and a step that fails names its key.
 */
export class UnsupportedKeys {
  /** The types Redocly makes itself, which a step may give too. */
  readonly #ownTypes: ReadonlySet<object>;
  /** The keys whose step failed, by document and pointer. */
  readonly #failed = new Map<string, UnsupportedKey>();
  /** Every key of this kind, by document and pointer. */
  readonly #met = new Map<string, UnsupportedKey>();
  /** The types that are values of the document, with the key that made each one a type. */
  readonly #valueTypes = new Map<object, UnsupportedKey>();

  constructor(ownTypes: ReadonlySet<object>) {
    this.#ownTypes = ownTypes;
  }

  /** Fail when a step failed. */
  assertNone(): void {
    if (this.#failed.size > 0) {
      throw unsupportedKeysError([...this.#failed.values()]);
    }
  }

  /**
   * The keys that Redocly may fail on in a later step, though this one could read them. The lint
   * and the bundle give a key next to a `$ref` the value its target has, and that is the member of
   * `Object.prototype` again where the target has no such key.
   */
  suspects(): readonly UnsupportedKey[] {
    return [...this.#met.values()];
  }

  isValueType(type: object): boolean {
    return this.#valueTypes.has(type);
  }

  /** Whether the step at `key` cannot fail in this way; a walk asks this for every key it meets. */
  isPlainKey(holder: { readonly properties: Properties }, key: string): boolean {
    return !this.#valueTypes.has(holder) && !isInheritedMember(holder.properties, key);
  }

  /**
   * The type `read` gives the value at `key`, no plain key of the type `holder`; undefined where
   * reading it fails as it does in Redocly. A type function of the user's config is not a member
   * of `Object.prototype`, so its errors reach the user as they are.
   */
  typeOf<T extends readonly [unknown, unknown]>(
    holder: object,
    placeOf: () => UnsupportedKey,
    read: () => T,
  ): T | undefined {
    const cause = this.#valueTypes.get(holder) ?? placeOf();
    this.#met.set(cause.source + cause.pointer, cause);
    try {
      const step = read();
      this.#addValueType(step[0], cause);
      return step;
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
      this.#failed.set(cause.source + cause.pointer, cause);
      return undefined;
    }
  }

  #addValueType(type: unknown, cause: UnsupportedKey): void {
    if (typeof type !== "object" || type === null || this.#ownTypes.has(type)) {
      return;
    }
    if (!this.#valueTypes.has(type)) {
      this.#valueTypes.set(type, cause);
    }
  }
}
