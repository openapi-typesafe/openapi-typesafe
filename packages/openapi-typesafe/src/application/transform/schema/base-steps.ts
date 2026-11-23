import { appendPointer, type PointerSegment } from "../../../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import {
  type BaseContext,
  type BaseSchema,
  expandedBases,
  type InlineLocation,
  NO_BASE_SCHEMAS,
} from "./base-schemas.js";
import { isExcludedProperty } from "./value-schemas.js";

/**
 * The step from the bases of a schema to the bases of a schema below it: each base's schema at
 * the same place (`baseSchemasAt`), as the generator types that place.
 */

const PROPERTIES = "properties";

/**
 * The slot of a schema typed at its holder's location next to other schemas
 * (`SchemaRequest.sharedSlot`): the holder's slot and path and the step into it.
 */
export function slotAfter(slot: string, path: string | undefined, step: readonly unknown[]) {
  return JSON.stringify([slot, path ?? null, step]);
}

/** Where an inline base's schema below it is typed: a property's own path, or a shared slot. */
function inlineAt(inline: InlineLocation, segments: readonly PointerSegment[]): InlineLocation {
  const [keyword, key] = segments;
  return keyword === PROPERTIES
    ? { ...inline, path: appendPointer(inline.path, [String(key)]) }
    : { ...inline, slot: slotAfter(inline.slot, inline.path, segments) };
}

/**
 * The schema of a base below it at `segments`; null where the base has none there. It is read
 * from the base's node, not by its pointer: each place below a deep `allOf` chain steps into
 * every base of it, so parsing a pointer for each would cost the square of the chain's length.
 */
function steppedBase(base: BaseSchema, segments: readonly PointerSegment[]): BaseSchema | null {
  let node = base.node;
  // Missing segments are skipped, as `appendPointer` skips them for a base in the document.
  for (const segment of segments.filter((part) => part !== undefined && part !== null)) {
    const isHolder = typeof node === "object" && node !== null;
    node = isHolder ? (node as Readonly<Record<string, unknown>>)[String(segment)] : undefined;
  }
  if (node === undefined) {
    return null;
  }
  const { route } = base;
  if (base.pointer !== null) {
    const pointer = appendPointer(base.pointer, segments);
    return { pointer, node, inline: null, omitted: [], route };
  }
  const inline = base.inline === null ? null : inlineAt(base.inline, segments);
  return { pointer: null, node, inline, omitted: [], route };
}

/**
 * Whether the type of a base has no property `key`: the `allOf` leaves it out (`omitted`), or
 * `--exclude-deprecated` drops it (`isKeptProperty`). The base then admits any value there.
 */
function isLeftOut(base: BaseSchema, key: string, context: BaseContext): boolean {
  if (base.omitted.includes(key)) {
    return true;
  }
  const properties = (base.node as SchemaObject | undefined)?.properties;
  return isExcludedProperty(properties?.[key], context);
}

/**
 * The bases of the schema at `segments` below the current one (`["properties", "mode"]`,
 * `["items"]`): each base's schema at the same place, where the base has one, and its parts.
 */
export function baseSchemasAt(
  bases: readonly BaseSchema[],
  segments: readonly PointerSegment[],
  context: BaseContext,
): readonly BaseSchema[] {
  if (bases.length === 0) {
    return NO_BASE_SCHEMAS;
  }
  const [keyword, key] = segments;
  const stepped: BaseSchema[] = [];
  for (const base of bases) {
    const isOmitted = keyword === PROPERTIES && isLeftOut(base, String(key), context);
    const next = isOmitted ? null : steppedBase(base, segments);
    if (next !== null) {
      stepped.push(next);
    }
  }
  return stepped.length === 0 ? NO_BASE_SCHEMAS : expandedBases(stepped, context);
}
