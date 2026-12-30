import { ERROR_CODES, OpenAPITypesafeError } from "../errors.js";
import { childPointer, ROOT_POINTER } from "./json-pointer.js";
import { ADDITIONAL_OPERATIONS_KEY, HTTP_METHODS, QUERY_METHOD } from "./path-item-object.js";

/**
 * The places of a document that hold a value of another kind than OpenAPI says: `get:` without a
 * value, a parameter that is a name, a number as an `operationId`. Only the parts the generator
 * reads are checked; a schema is checked where it is transformed.
 */
interface InvalidObject {
  readonly pointer: string;
  /** What OpenAPI expects there, with its article: `an Operation Object`. */
  readonly expected: string;
  readonly received: string;
}

/** The kind of value a place holds, and the shapes of the values below it. */
interface Shape {
  readonly kind: "object" | "list" | "string";
  readonly expected: string;
  /** The shapes of the named fields; a field without one is not checked. */
  readonly fields?: Readonly<Record<string, Shape>>;
  /** The shape of every entry of a map or a list. */
  readonly entries?: Shape;
}

const objectShape = (expected: string, fields?: Readonly<Record<string, Shape>>): Shape => ({
  kind: "object",
  expected,
  ...(fields === undefined ? {} : { fields }),
});
const mapOf = (entries: Shape): Shape => ({ kind: "object", expected: "a map", entries });
const listOf = (entries: Shape): Shape => ({ kind: "list", expected: "a list", entries });

const PARAMETER = objectShape("a Parameter Object");
const REQUEST_BODY = objectShape("a Request Body Object");
const RESPONSE = objectShape("a Response Object");

const OPERATION = objectShape("an Operation Object", {
  operationId: { kind: "string", expected: "a string" },
  parameters: listOf(PARAMETER),
  requestBody: REQUEST_BODY,
  responses: mapOf(RESPONSE),
});

const PATH_ITEM = objectShape("a Path Item Object", {
  ...Object.fromEntries([...HTTP_METHODS, QUERY_METHOD].map((method) => [method, OPERATION])),
  parameters: listOf(PARAMETER),
  [ADDITIONAL_OPERATIONS_KEY]: mapOf(OPERATION),
});

const DOCUMENT = objectShape("an OpenAPI Object", {
  paths: mapOf(PATH_ITEM),
  webhooks: mapOf(PATH_ITEM),
  components: objectShape("a Components Object", {
    responses: mapOf(RESPONSE),
    parameters: mapOf(PARAMETER),
    requestBodies: mapOf(REQUEST_BODY),
    headers: mapOf(objectShape("a Header Object")),
    pathItems: mapOf(PATH_ITEM),
  }),
});

function kindOf(value: unknown): string {
  if (value === null) {
    return "null";
  }
  return Array.isArray(value) ? "list" : typeof value;
}

/** The shape of the entry `key` of a value of this shape, if it is checked. */
function entryShape(shape: Shape, key: string): Shape | undefined {
  const { fields = {} } = shape;
  return shape.entries ?? (Object.hasOwn(fields, key) ? fields[key] : undefined);
}

function invalidBelow(value: unknown, shape: Shape, pointer: string): InvalidObject[] {
  const received = kindOf(value);
  if (received !== shape.kind) {
    return [{ pointer, expected: shape.expected, received }];
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([key, entry]) => {
    const below = entryShape(shape, key);
    // `undefined` is a field left out, in a document given as an object.
    return below === undefined || entry === undefined
      ? []
      : invalidBelow(entry, below, childPointer(pointer, key));
  });
}

/**
 * What to throw for an error of a step that read the document: `SCHEMA_OBJECT_INVALID` with the
 * first value of a wrong kind when the step failed on one (a `TypeError`), else the error itself.
 * The document is searched only after a step failed: the generator reads past many wrong values,
 * and those documents keep their types.
 */
export function withInvalidObjectNamed(error: unknown, document: unknown): unknown {
  const [first] = error instanceof TypeError ? invalidBelow(document, DOCUMENT, ROOT_POINTER) : [];
  if (first === undefined) {
    return error;
  }
  const { pointer, expected, received } = first;
  return new OpenAPITypesafeError({
    code: ERROR_CODES.SCHEMA_OBJECT_INVALID,
    message: `Expected ${expected}, received ${received} at ${pointer}`,
    details: { path: pointer, received },
    cause: error,
  });
}
