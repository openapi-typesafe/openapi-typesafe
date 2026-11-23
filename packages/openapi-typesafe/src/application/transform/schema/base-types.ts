/**
 * The shapes the reader of `allOf` bases works with (`base-schemas.ts`, `base-parts.ts`), apart
 * from the reader, so the schema context can hold its readings (`BaseReadings`).
 */

/**
 * Where an inline schema is typed: the location path and the slot there
 * (`SchemaRequest.sharedSlot`), which name its `--enum` enum. `isLater` says whether it is a part
 * of the `allOf` after the one typed with it (`inlineParts`): of two enums of one place, only the
 * earlier part's takes the other's members, so the two never take each other's.
 */
export interface InlineLocation {
  readonly path: string | undefined;
  readonly slot: string;
  readonly isLater: boolean;
}

/**
 * A schema that TypeScript intersects with another one at that schema's place
 * (`Pet & { mode?: CatMode }`). Either it is typed at a location of its own, which the place
 * cannot change: `pointer` is that schema in the document, with every `$ref` on the way followed
 * (a `$ref` item's schema, or a part of it). Or it is typed inline at the same location and slot
 * as the schema (`inline`, `pointer` null): the own keywords next to an `allOf`, or another inline
 * item of it. `omitted` are the property keys the type leaves out of the schema (`Omit<Pet,
 * "kind">` for a discriminator), at its own level only. `isInNullable` says whether a schema whose
 * `allOf` or union holds it prints `| null` around it (`isCompositionNullable`): its type then
 * admits `null` at the place, whatever its own keywords say. `variant` is the `$ref` of the union
 * variant the schema is part of, where a union next to the place's own keywords holds it
 * (`{ oneOf: [$ref: Pet], properties }`), else null: the place intersects the union, so a value
 * takes the form of each variant (`variantDecisions`).
 */
export interface BaseSchema {
  readonly pointer: string | null;
  readonly node: unknown;
  readonly inline: InlineLocation | null;
  readonly omitted: readonly string[];
  readonly isInNullable: boolean;
  readonly variant: string | null;
}

/** Parts in order: bases, and lists of parts read once (a base's own parts). */
export interface BaseParts {
  readonly items: readonly BasePart[];
  /** Whether a base in it is typed inline (`BaseSchema.inline`); one read at a pointer is not. */
  readonly hasInline: boolean;
}

export type BasePart = BaseSchema | BaseParts;
