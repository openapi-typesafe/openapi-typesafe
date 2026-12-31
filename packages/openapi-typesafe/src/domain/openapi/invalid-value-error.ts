import { ERROR_CODES, OpenAPITypesafeError, type OpenAPITypesafeErrorInit } from "../errors.js";
import { childPointer } from "./json-pointer.js";

/** A value as messages name it: `null` and `Array` are no objects to a reader of the document. */
function receivedKind(value: unknown): string {
  if (value === null) {
    return "null";
  }
  return Array.isArray(value) ? "Array" : typeof value;
}

/** Where a value is in the document: the object that holds it, and its key there. */
export interface ValuePlace {
  readonly holder: object;
  readonly key: string | number;
}

/**
 * An error about a value of the document that has no pointer yet. The code that reads a value
 * knows the object that holds it, not where that object is in the document, so the run finds the
 * object there and calls `at` (`withPlacesNamed`).
 */
export abstract class DocumentValueError extends OpenAPITypesafeError {
  // Private, and read through the prototype: a printed error must not show the document.
  readonly #holder: object | undefined;

  protected constructor(init: OpenAPITypesafeErrorInit, holder: object | undefined) {
    super(init);
    this.#holder = holder;
  }

  /** The object to find in the document; undefined when the place is named already. */
  get holder(): object | undefined {
    return this.#holder;
  }

  /**
   * The same error with its place: `pointer` is where the holder is, in the document `source`
   * when that is not the root.
   */
  abstract at(pointer: string, source?: string): DocumentValueError;
}

/** What a value should have been, with its article: `a list`, `an Operation Object`. */
export interface ValueMismatch {
  readonly expected: string;
  readonly value: unknown;
}

/** Where an invalid value is, as far as the code that throws knows it. */
export interface KnownPlace {
  /** The object to find in the document, when the pointer is not known yet. */
  readonly place?: ValuePlace | undefined;
  /** The pointer, or the best one known without the document. */
  readonly path?: string | undefined;
  /** The document, when it is not the root. */
  readonly source?: string | undefined;
}

function keyText(key: string | number): string {
  return typeof key === "number" ? ` as item ${key} of a list` : ` in "${key}"`;
}

function placeText({ place, path, source }: KnownPlace): string {
  if (path === undefined) {
    return place === undefined ? "" : keyText(place.key);
  }
  return source === undefined ? ` at ${path}` : ` at ${path} in ${source}`;
}

/** A value of a kind the generator cannot read: a number as an `operationId`, `allOf: 3`. */
export class InvalidValueError extends DocumentValueError {
  readonly #mismatch: ValueMismatch;
  readonly #place: ValuePlace | undefined;

  constructor(mismatch: ValueMismatch, known: KnownPlace) {
    const { place, path, source } = known;
    const received = receivedKind(mismatch.value);
    super(
      {
        code: ERROR_CODES.SCHEMA_OBJECT_INVALID,
        message: `Expected ${mismatch.expected}, received ${received}${placeText(known)}`,
        details: { path, received, ...(source === undefined ? {} : { source }) },
      },
      place?.holder,
    );
    this.#mismatch = mismatch;
    this.#place = place;
  }

  at(pointer: string, source?: string): InvalidValueError {
    const key = this.#place?.key;
    const path = key === undefined ? pointer : childPointer(pointer, String(key));
    return new InvalidValueError(this.#mismatch, { path, source });
  }
}

/** The property a schema declares, and its value, which is no schema. */
export interface InvalidProperty {
  readonly key: string;
  readonly value: unknown;
}

/** A property whose value is neither a Schema Object nor a boolean; `path` is its schema's. */
export class InvalidPropertyError extends DocumentValueError {
  readonly #property: InvalidProperty;

  constructor(path: string | undefined, property: InvalidProperty, schema?: object) {
    const received = receivedKind(property.value);
    const expected = `Expected Schema Object or boolean, got ${received}`;
    super(
      {
        code: ERROR_CODES.SCHEMA_PROPERTY_INVALID,
        message: `${path}: invalid property ${property.key}. ${expected}`,
        details: { path, property: property.key, received },
      },
      schema,
    );
    this.#property = property;
  }

  at(pointer: string): InvalidPropertyError {
    return new InvalidPropertyError(pointer, this.#property);
  }
}
