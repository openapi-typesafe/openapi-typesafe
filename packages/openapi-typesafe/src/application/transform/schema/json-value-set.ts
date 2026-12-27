/**
 * A set of JSON values, two of them equal where their JSON texts are. Strings, booleans and finite
 * numbers are held as themselves, since their texts are equal exactly where they are, so a lookup
 * writes no text; other values (`null`, objects, arrays, numbers JSON writes as `null`) by text.
 */
export class JsonValueSet {
  private readonly plain = new Set<unknown>();
  private readonly texts = new Set<string>();

  constructor(values: readonly unknown[]) {
    for (const value of values) {
      if (isPlain(value)) {
        this.plain.add(value);
      } else {
        this.texts.add(JSON.stringify(value));
      }
    }
  }

  has(value: unknown): boolean {
    return isPlain(value) ? this.plain.has(value) : this.texts.has(JSON.stringify(value));
  }
}

/** Whether a value's JSON text is equal to another's exactly where the two values are equal. */
function isPlain(value: unknown): boolean {
  return (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}
