import { appendPointer, type PointerSegment } from "../../../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import {
  DeferredParts,
  expandedBases,
  isBaseParts,
  isKnownEmpty,
  joinedParts,
  NO_BASE_SCHEMAS,
} from "./base-parts.js";
import type { BaseContext } from "./base-schemas.js";
import type { BasePart, BaseParts, BaseSchema, InlineLocation } from "./base-types.js";
import { OtherParts, type Step } from "./sibling-parts.js";
import { isExcludedProperty } from "./value-schemas.js";

/**
 * The step from the bases of a schema to the bases of a schema below it: each base's schema at
 * the same place (`baseSchemasAt`), as the generator types that place.
 */

const PROPERTIES = "properties";

/** Where an inline base's schema below it is typed: a property's own path, or a shared slot. */
function inlineAt(
  inline: InlineLocation,
  segments: readonly PointerSegment[],
  context: BaseContext,
): InlineLocation {
  const [keyword, key] = segments;
  return keyword === PROPERTIES
    ? { ...inline, path: context.slots.pathBelow(inline.path, [String(key)]) }
    : { ...inline, slot: context.slots.after(inline.slot, inline.path, segments) };
}

/**
 * The schema of a base below it at `segments`; null where the base has none there. It is read
 * from the base's node, not by its pointer: each place below a deep `allOf` chain steps into
 * every base of it, so parsing a pointer for each would cost the square of the chain's length.
 */
function steppedBase(
  base: BaseSchema,
  segments: readonly PointerSegment[],
  context: BaseContext,
): BaseSchema | null {
  let node = base.node;
  // Missing segments are skipped, as `appendPointer` skips them for a base in the document.
  for (const segment of segments.filter((part) => part !== undefined && part !== null)) {
    const isHolder = typeof node === "object" && node !== null;
    node = isHolder ? (node as Readonly<Record<string, unknown>>)[String(segment)] : undefined;
  }
  if (node === undefined) {
    return null;
  }
  // A property of a nullable object is not nullable itself: the step leaves the `| null`.
  // Below a whole union, a variant is intersected with the place (`BaseSchema.isAlternative`).
  const below = {
    node,
    omitted: [],
    isInNullable: false,
    variant: base.variant,
    holder: base.holder,
  };
  const isAlternative = false;
  if (base.pointer !== null) {
    const pointer = appendPointer(base.pointer, segments);
    return { ...below, pointer, inline: null, isAlternative };
  }
  const inline = base.inline === null ? null : inlineAt(base.inline, segments, context);
  return { ...below, pointer: null, inline, isAlternative };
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

/** The bases at `segments` below the bases of one list (`baseSchemasAt`). */
function basesBelow(
  bases: readonly BaseSchema[],
  segments: readonly PointerSegment[],
  context: BaseContext,
) {
  const [keyword, key] = segments;
  const stepped: BaseSchema[] = [];
  for (const base of bases) {
    const isOmitted = keyword === PROPERTIES && isLeftOut(base, String(key), context);
    const next = isOmitted ? null : steppedBase(base, segments, context);
    if (next !== null) {
      stepped.push(next);
    }
  }
  return stepped.length === 0 ? NO_BASE_SCHEMAS : expandedBases(stepped, context);
}

/**
 * The items of a list, each run of bases next to each other as one list, in order: the order of
 * the parts is the order the bases decide in (`addOwnParts`).
 */
function steppedRuns(parts: BaseParts, step: (run: readonly BasePart[]) => BaseParts) {
  const runs: BaseParts[] = [];
  let bases: BaseSchema[] = [];
  for (const part of parts.items) {
    if (!isBaseParts(part)) {
      bases.push(part);
      continue;
    }
    runs.push(step(bases), step([part]));
    bases = [];
  }
  runs.push(step(bases));
  return runs;
}

/** The parts below a run: a list's own parts below it, or the bases' below them. */
function runBelow(run: readonly BasePart[], step: Step, context: BaseContext): BaseParts {
  const [first] = run;
  if (first !== undefined && isBaseParts(first)) {
    return partsBelow(first, step, context);
  }
  return run.length === 0
    ? NO_BASE_SCHEMAS
    : basesBelow(run as BaseSchema[], step.segments, context);
}

/** The parts below one list: read once for all parts of a schema, or its items' one by one. */
function readPartsBelow(parts: BaseParts, step: Step, context: BaseContext): BaseParts {
  return parts instanceof OtherParts
    ? parts.stepped(step, (list) => partsBelow(list, step, context))
    : joinedParts(steppedRuns(parts, (run) => runBelow(run, step, context)));
}

/** The parts below one list, read once per list and step (`BaseReadings.steps`). */
function partsBelow(list: BaseParts, step: Step, context: BaseContext): BaseParts {
  const parts = list instanceof DeferredParts ? list.list : list;
  const { key } = step;
  const memo = context.baseReadings?.steps;
  const known = memo?.get(parts)?.get(key);
  if (known !== undefined) {
    return known;
  }
  const below = readPartsBelow(parts, step, context);
  const byStep = memo?.get(parts) ?? new Map<string, BaseParts>();
  byStep.set(key, below);
  memo?.set(parts, byStep);
  return below;
}

/**
 * The bases of the schema at `segments` below the current one (`["properties", "mode"]`,
 * `["items"]`): each base's schema at the same place, where the base has one, and its parts.
 */
export function baseSchemasAt(
  bases: BaseParts,
  segments: readonly PointerSegment[],
  context: BaseContext,
): BaseParts {
  if (isKnownEmpty(bases)) {
    return NO_BASE_SCHEMAS;
  }
  const read = () => partsBelow(bases, { segments, key: JSON.stringify(segments) }, context);
  // A step keeps each base inline or at its pointer, so it adds no inline base.
  return new DeferredParts(read, bases.hasInline);
}
