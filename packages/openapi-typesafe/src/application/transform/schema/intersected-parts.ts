import type { Schema, SchemaObject } from "../../../domain/openapi/schema-object.js";
import {
  expandedBases,
  isKnownEmpty,
  joinedParts,
  mappedInlineParts,
  NO_BASE_SCHEMAS,
} from "./base-parts.js";
import { isReadingBases } from "./base-schemas.js";
import type { BaseParts, BaseSchema } from "./base-types.js";
import type { SchemaRequest } from "./schema-rule.js";

/**
 * The parts of a schema with `allOf` that TypeScript intersects at the schema's location: its own
 * keywords and its inline items. Each is a base of the others (`SchemaRequest.baseSchemas`), so a
 * literal in one is typed by an enum member another declares at the same place (`enumRule`).
 */

/** The parts each schema's request intersects it with: none, or one list per part. */
export type InlineParts = readonly BaseParts[];

/** The request with more bases. */
export function withBases(request: SchemaRequest, bases: BaseParts): SchemaRequest {
  return isKnownEmpty(bases)
    ? request
    : { ...request, baseSchemas: joinedParts([request.baseSchemas, bases]) };
}

/** Whether an `allOf` item is typed inline at the schema's location: not a `$ref`. */
function isInlineItem(item: Schema): boolean {
  return typeof item === "object" && item !== null && !("$ref" in item);
}

/**
 * The inline parts of a schema, as bases of each other: its own keywords first (not its `allOf`,
 * whose items are parts of their own), then each inline `allOf` item with its parts; none for a
 * `$ref` item, which is a base already. None where the bases are not read (`isReadingBases`).
 */
export function inlineParts(
  schema: SchemaObject,
  items: readonly Schema[],
  request: SchemaRequest,
): InlineParts {
  if (!isReadingBases(request.context)) {
    return [];
  }
  const inline = { path: request.location.path, slot: request.sharedSlot, isLater: false };
  const part = (node: unknown): BaseSchema => ({
    pointer: null,
    node,
    inline,
    omitted: [],
    isInNullable: false,
    variant: null,
    holder: null,
    isAlternative: false,
  });
  const itemParts = items.map((item) =>
    isInlineItem(item) ? expandedBases([part(item)], request.context) : NO_BASE_SCHEMAS,
  );
  return [{ items: [part(schema)], hasInline: true }, ...itemParts];
}

/** The own keywords' place in `inlineParts`; the `allOf` item at `index` is at `index + 1`. */
export const OWN_KEYWORDS_PART = 0;

/** A base of a part, marked as a later part of the `allOf` or not (`InlineLocation.isLater`). */
function placed(base: BaseSchema, isLater: boolean): BaseSchema {
  return base.inline === null ? base : { ...base, inline: { ...base.inline, isLater } };
}

/** The request of one inline part (`inlineParts` at `index`): the others are its bases. */
export function partRequest(
  parts: InlineParts,
  index: number,
  request: SchemaRequest,
): SchemaRequest {
  const bases = parts.flatMap((part, other) =>
    other === index ? [] : [mappedInlineParts(part, (base) => placed(base, other > index))],
  );
  return withBases(request, joinedParts(bases));
}
