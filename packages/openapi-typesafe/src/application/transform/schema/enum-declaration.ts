import { isAbsent, textAt } from "../../../domain/openapi/document-reads.js";
import { parseRefPointer } from "../../../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import { FIX } from "../../../domain/output-fixes.js";
import { NUMBER_PREFIX } from "../footer/enum-naming.js";
import type {
  EnumDeclarationRequest,
  EnumMemberMetadata,
  SchemaOptions,
} from "./schema-context.js";

/** The TypeScript enum `--enum` declares for a schema: its name, values and member metadata. */

/** Removed from generated names, so `#/components/schemas/Status` gives `Status`. */
const COMPONENT_SCHEMAS_PREFIX = "components/schemas";

/** A name from the schema's pointer: `#/components/schemas/Pet/status` → `/Pet/status`. */
export function nameFromPath(path: string | undefined): string {
  return parseRefPointer(path ?? "")
    .join("/")
    .replace(COMPONENT_SCHEMAS_PREFIX, "");
}

/** `#/components/schemas/Name`, and no deeper pointer. */
const COMPONENT_SCHEMA_RE = /^#\/components\/schemas\/[^/]+$/;

function hasEnumMetadata(schema: SchemaObject): boolean {
  return [
    schema["x-enum-varnames"],
    schema["x-enumNames"],
    schema["x-enum-descriptions"],
    schema["x-enumDescriptions"],
  ].some(Array.isArray);
}

/**
 * The values a TypeScript enum declares, with their positions in `enum`. With the
 * `nullable-enums` fix a `null` value is left out (upstream #1872): an enum member cannot be
 * `null`, so the type adds it as `| null` instead (`tsEnumType`).
 */
export function tsEnumEntries(schema: SchemaObject, options: SchemaOptions): [unknown, number][] {
  const entries = (schema.enum ?? []).map((value, index): [unknown, number] => [value, index]);
  return options.fixes.has(FIX.NULLABLE_ENUMS)
    ? entries.filter(([value]) => value !== null)
    : entries;
}

/**
 * Whether `--enum` types the schema as a TypeScript enum, not as a union of its values: string
 * and number enums. The original meant to allow `null` too, but tested `typeof value` against
 * `null`, so an enum containing null stays a union; the `nullable-enums` fix declares its other
 * values.
 */
export function isTsEnum(schema: SchemaObject, options: SchemaOptions): boolean {
  if (!options.enum || !schema.enum) {
    return false;
  }
  const entries = tsEnumEntries(schema, options);
  // An empty `enum` stays an empty TypeScript enum, as the original made it; an enum of only
  // `null` has no member left once the fix drops `null`, so it stays a union.
  const isOnlyNull = entries.length === 0 && schema.enum.length > 0;
  const isSupported =
    !isOnlyNull && entries.every(([value]) => ["string", "number"].includes(typeof value));
  // `--conditional-enums` converts only enums that carry x-enum-* metadata.
  return isSupported && (!options.conditionalEnums || hasEnumMetadata(schema));
}

type MetadataKey = Extract<keyof SchemaObject, `x-enum${string}`>;

/** The lists of member names, and of descriptions: the first with a value for a member counts. */
const NAME_KEYS: readonly MetadataKey[] = ["x-enum-varnames", "x-enumNames"];
const DESCRIPTION_KEYS: readonly MetadataKey[] = ["x-enum-descriptions", "x-enumDescriptions"];

/**
 * The value of the member at `index` in the first of the lists that has one. YAML reads a name
 * such as `404` or `true` as a number or a boolean, so any value is read as its text; an object
 * has none.
 */
function metadataValue(schema: SchemaObject, keys: readonly MetadataKey[], index: number): unknown {
  for (const key of keys) {
    const list: readonly unknown[] = schema[key] ?? [];
    const value = list[index];
    if (!isAbsent(value)) {
      const isObject = typeof value === "object" && !Array.isArray(value);
      return isObject ? textAt(list, index) : value;
    }
  }
  return undefined;
}

/** The text of a metadata value; undefined for none. */
function metadataText(value: unknown): string | undefined {
  return value === undefined ? undefined : String(value);
}

/**
 * The name a metadata value gives. A list is read by its first item, and one without text
 * (`[null]`) counts as the number 0, as in the original: its name starts like that of a number.
 */
function metadataName(value: unknown): string | undefined {
  const isNumberLike = Array.isArray(value) && String(value[0] ?? "") === "";
  return isNumberLike ? `${NUMBER_PREFIX}${String(value)}` : metadataText(value);
}

function enumMetadata(
  schema: SchemaObject,
  entries: readonly [unknown, number][],
): EnumMemberMetadata[] {
  return entries.map(([, index]) => ({
    name: metadataName(metadataValue(schema, NAME_KEYS, index)),
    description: metadataText(metadataValue(schema, DESCRIPTION_KEYS, index)),
  }));
}

/** The enum declaration of `schema` typed at `path`; its values are strings and numbers. */
export function enumRequest(
  schema: SchemaObject,
  path: string | undefined,
  options: SchemaOptions,
): EnumDeclarationRequest {
  const entries = tsEnumEntries(schema, options);
  return {
    name: nameFromPath(path),
    isComponentSchema: COMPONENT_SCHEMA_RE.test(path ?? ""),
    values: entries.map(([value]) => value as string | number),
    metadata: enumMetadata(schema, entries),
  };
}
