import { originOf } from "./derived-object.js";
import { InvalidValueError } from "./invalid-value-error.js";
import type { Schema } from "./schema-object.js";

/**
 * Reads of document values that the default lint does not check (`parameters: [id]`). Each read
 * accepts what the generator always read past (a missing list, a number where a map belongs), so
 * a document that has types keeps them; a value it cannot read is an error with its place.
 */

/** What a place should hold, as an error names it. */
export const EXPECTED = {
  SCHEMA: "SchemaObject",
  OPERATION: "an Operation Object",
  PATH_ITEM: "a Path Item Object",
  PARAMETER: "a Parameter Object",
  REQUEST_BODY: "a Request Body Object",
  RESPONSE: "a Response Object",
  HEADER: "a Header Object",
  MEDIA_TYPE: "a Media Type Object",
  LIST: "a list",
  MAP: "a map",
  OBJECT: "an object",
  STRING: "a string",
} as const;

export type Expected = (typeof EXPECTED)[keyof typeof EXPECTED];

type Key = string | number;

function valueAt(holder: object, key: Key): unknown {
  return (holder as Readonly<Record<Key, unknown>>)[key];
}

/** The error for the value `holder` has at `key`; `path` is used where the holder is not found. */
export function invalidValueAt(
  holder: object,
  key: Key,
  expected: Expected,
  path?: string,
): InvalidValueError {
  const mismatch = { expected, value: valueAt(holder, key) };
  return new InvalidValueError(mismatch, { place: { holder: originOf(holder), key }, path });
}

const isObject = (value: unknown): boolean => typeof value === "object" && value !== null;
const isPresent = (value: unknown): boolean => !isAbsent(value);

/**
 * Whether a field of a document has no value. A key without a value (`properties:`) is `null` in
 * YAML, and it says no more than a key that is not there, so every reader of an optional field
 * asks here instead of comparing with `undefined`.
 */
export function isAbsent(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

/** The object at `key` (a list counts); use it where the value is present. */
export function objectAt<T>(holder: object, key: Key, expected: Expected): T {
  if (!isObject(valueAt(holder, key))) {
    throw invalidValueAt(holder, key, expected);
  }
  return valueAt(holder, key) as T;
}

/** The text at `key`, such as an `operationId` or a `$ref`. */
export function textAt(holder: object, key: Key): string {
  const value = valueAt(holder, key);
  if (typeof value !== "string") {
    throw invalidValueAt(holder, key, EXPECTED.STRING);
  }
  return value;
}

/** The `$ref` of an object that has one. */
export function refOfReference(reference: object): string {
  return textAt(reference, "$ref");
}

/** The list at `key`; a missing one, or an empty text, is an empty list. */
export function listAt(holder: object, key: Key): readonly unknown[] {
  const list = valueAt(holder, key) ?? [];
  if (!Array.isArray(list) && list !== "") {
    throw invalidValueAt(holder, key, EXPECTED.LIST);
  }
  return list === "" ? [] : (list as readonly unknown[]);
}

/** The list at `key`, each item an object. */
export function objectListAt<T>(holder: object, key: Key, expected: Expected): readonly T[] {
  const list = listAt(holder, key);
  // Not `forEach`: it skips a hole, which reads as `undefined`.
  for (let index = 0; index < list.length; index++) {
    objectAt(list, index, expected);
  }
  return list as readonly T[];
}

type EntryCheck = (value: unknown) => boolean;

function mapAt<T>(holder: object, key: Key, expected: Expected, isReadable: EntryCheck) {
  const map = valueAt(holder, key);
  // The characters of a text are its entries, as `Object.entries` reads it.
  if (typeof map === "string" && map !== "" && !isReadable(map)) {
    throw invalidValueAt(holder, key, EXPECTED.MAP);
  }
  if (!isPresent(map)) {
    return {};
  }
  // A number or a boolean has no entries.
  const invalid = Object.entries(map as object).find(([, value]) => !isReadable(value));
  if (invalid !== undefined) {
    throw invalidValueAt(map as object, invalid[0], expected);
  }
  return map as Readonly<Record<string, T>>;
}

/** The map at `key`, each value an object; a missing map is empty. */
export function objectMapAt<T>(
  holder: object,
  key: Key,
  expected: Expected,
): Readonly<Record<string, T>> {
  return mapAt<T>(holder, key, expected, isObject);
}

/** As `objectMapAt`, for values the generator reads as empty objects when they are no objects. */
export function presentMapAt<T>(
  holder: object,
  key: Key,
  expected: Expected,
): Readonly<Record<string, T>> {
  return mapAt<T>(holder, key, expected, isPresent);
}

/** As `objectMapAt`; a value that is missing (`get:` without one) stays in the map. */
export function optionalMapAt<T>(
  holder: object,
  key: Key,
  expected: Expected,
): Readonly<Record<string, T | undefined>> {
  return mapAt<T | undefined>(holder, key, expected, (value) => !value || isObject(value));
}

/** As `objectMapAt`, for values that are checked where each one is read. */
export function anyMapAt<T>(holder: object, key: Key): Readonly<Record<string, T>> {
  return mapAt<T>(holder, key, EXPECTED.OBJECT, () => true);
}

/** The schemas by name at `key`, or what stands for one. */
export function schemaMapAt(holder: object, key: Key): Readonly<Record<string, Schema>> {
  return mapAt<Schema>(holder, key, EXPECTED.SCHEMA, (value) => !isInvalidSchema(value));
}

/** Whether a value is no schema: a missing one is `never`, and a boolean is a schema. */
export function isInvalidSchema(value: unknown): boolean {
  return Boolean(value) && value !== true && (typeof value !== "object" || Array.isArray(value));
}

/** The schema at `key`, or what stands for one; `path` is where its type is generated. */
export function schemaAt(holder: object, key: Key, path: string | undefined): Schema | undefined {
  if (isInvalidSchema(valueAt(holder, key))) {
    throw invalidValueAt(holder, key, EXPECTED.SCHEMA, path);
  }
  return valueAt(holder, key) as Schema | undefined;
}
