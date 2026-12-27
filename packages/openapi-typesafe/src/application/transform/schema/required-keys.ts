/**
 * The `required` keys of a schema: the string entries of its list, or undefined where `required`
 * is not an array. JSON Schema allows only a list of strings. An entry that is not a string is
 * dropped and the others are kept, so `["id", 5]` requires `id`, as `type` and `enum` keep their
 * valid entries. A value that is not an array (a string, `true`, a number, an object, `null`) is
 * ignored as if it were absent: a string is not read as its characters.
 */
export function requiredKeysOf(schema: {
  readonly required?: unknown;
}): readonly string[] | undefined {
  const { required } = schema;
  if (!Array.isArray(required)) {
    return undefined;
  }
  return required.every(isString) ? (required as readonly string[]) : required.filter(isString);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}
