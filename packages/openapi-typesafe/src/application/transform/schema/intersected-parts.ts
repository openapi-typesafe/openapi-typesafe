import type { Schema, SchemaObject } from "../../../domain/openapi/schema-object.js";
import { expandedBases, isKnownEmpty, joinedParts, NO_BASE_SCHEMAS } from "./base-parts.js";
import { isReadingBases } from "./base-schemas.js";
import type { BaseParts, BaseSchema } from "./base-types.js";
import { OWN_KEYWORDS_RANK, rankBelow } from "./inline-ranks.js";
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
  const part = (node: unknown, index: number): BaseSchema => ({
    pointer: null,
    node,
    inline: {
      path: request.location.path,
      slot: request.sharedSlot,
      rank: rankBelow(request.inlineRank, index),
    },
    omitted: [],
    isInNullable: false,
    variant: null,
    holder: null,
    isAlternative: false,
  });
  const itemParts = items.map((item, index) => {
    const base = part(item, OWN_KEYWORDS_PART + index + 1);
    return isInlineItem(item) ? expandedBases([base], request.context) : NO_BASE_SCHEMAS;
  });
  return [{ items: [part(schema, OWN_KEYWORDS_PART)], hasInline: true }, ...itemParts];
}

/** The own keywords' place in `inlineParts`; the `allOf` item at `index` is at `index + 1`. */
export const OWN_KEYWORDS_PART = OWN_KEYWORDS_RANK;

/**
 * The request of one inline part (`inlineParts` at `index`): the others are its bases, and its
 * rank is the part's own (`inline-ranks.ts`).
 */
export function partRequest(
  parts: InlineParts,
  index: number,
  request: SchemaRequest,
): SchemaRequest {
  const bases = parts.filter((_, other) => other !== index);
  const inlineRank = rankBelow(request.inlineRank, index);
  return { ...withBases(request, joinedParts(bases)), inlineRank };
}
