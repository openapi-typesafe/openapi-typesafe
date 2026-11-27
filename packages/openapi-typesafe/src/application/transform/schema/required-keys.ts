/**
 * The `required` keys of a schema: its list where it is an array of strings, else undefined.
 * JSON Schema allows only such a list. Any other value is ignored as if it were absent, as the
 * generator ignores other malformed keywords (`enum: "a"`, `properties: 5`): a string is not read
 * as its characters, and `true` or an object does not fail as a list.
 */
export function requiredKeysOf(schema: {
  readonly required?: unknown;
}): readonly string[] | undefined {
  const { required } = schema;
  return Array.isArray(required) && required.every((key) => typeof key === "string")
    ? (required as readonly string[])
    : undefined;
}
