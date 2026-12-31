import type { JsonValueSet } from "./json-value-set.js";

/**
 * The shapes the reader of `allOf` bases works with (`base-schemas.ts`, `base-parts.ts`), apart
 * from the reader, so the schema context can hold its readings (`BaseReadings`).
 */

/**
 * Where a schema is among the inline schemas intersected at its location (`inline-ranks.ts`): its
 * index among the parts of the schema at `parent`, which nested schemas share instead of copying.
 */
export interface InlineRank {
  readonly parent: InlineRank | null;
  readonly index: number;
  /** The number of indexes from the location's own schema to this one. */
  readonly depth: number;
}

/**
 * Where an inline schema is typed: the location path and the slot there
 * (`SchemaRequest.sharedSlot`), which name its `--enum` enum, and its rank among the schemas
 * intersected there (`InlineRank`): of two enums of one place, only the earlier part's takes the
 * other's members, so the two never take each other's.
 */
export interface InlineLocation {
  readonly path: string | undefined;
  readonly slot: string;
  readonly rank: InlineRank;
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
 * admits `null` at the place, whatever its own keywords say. `variant` names the union variant
 * the schema is part of, where a union the place intersects holds it (`{ oneOf: [$ref: Pet],
 * properties }`, or a base's union), else null: the place intersects the union, so a value takes
 * the form of each variant (`variantDecisions`). `holder` is the schema read at a pointer whose
 * union the variant is (`Pet` for a variant of `Pet`, also where it is read at `Pet`'s `mode`);
 * null for a union of the place itself or of an inline schema. A variant of a variant keeps the
 * outer holder: the inner union is one more choice inside the outer one. `isAlternative` says
 * whether the schema is a variant of a union that is a base's whole type (`allOf: [{ oneOf: [A,
 * B] }]`), at the union's own level: a value there is typed by the union as one base
 * (`unionAlternatives`), not by each variant. Below that level the variant is intersected with
 * the place like any other (`steppedBase`).
 */
export interface BaseSchema {
  readonly pointer: string | null;
  readonly node: unknown;
  readonly inline: InlineLocation | null;
  readonly omitted: readonly string[];
  readonly isInNullable: boolean;
  readonly variant: string | null;
  readonly holder: string | null;
  readonly isAlternative: boolean;
}

/** Parts in order: bases, and lists of parts read once (a base's own parts). */
export interface BaseParts {
  readonly items: readonly BasePart[];
  /** Whether a base in it is typed inline (`BaseSchema.inline`); one read at a pointer is not. */
  readonly hasInline: boolean;
}

export type BasePart = BaseSchema | BaseParts;

/**
 * The union variant parts of a list (`variantGroupsOf`): its own variant bases and the segments
 * of its lists, in order. Segments are shared, never copied, between the lists that hold them.
 */
export interface VariantSegments {
  readonly items: readonly (VariantSegments | BaseSchema)[];
}

/**
 * The inline parts of a list that type some values in another form (`firstInlineDecision`), in
 * part order, up to the first that decides at any rank. `latest` holds the latest rank among the
 * parts up to each index (null while none has a rank), so the first part later than a rank is
 * found by a binary search.
 */
export interface InlineCandidates {
  readonly bases: readonly BaseSchema[];
  readonly latest: readonly (InlineRank | null)[];
}

/**
 * The inline parts of a list that may type a place's values (`inlineListOf`): its inline bases
 * that are no union variant, in part order; the latest rank among them (null while none has a
 * rank); and those that list values in a schema at a location of its own, which may end the
 * candidates (`InlineCandidates`).
 */
export interface InlineList {
  readonly parts: readonly BaseSchema[];
  readonly latest: InlineRank | null;
  readonly ending: readonly BaseSchema[];
}

/** The owner's enum that types some values, and the member name of each value. */
export interface OwnerEnum {
  readonly name: string;
  readonly members: ReadonlyMap<string | number, string>;
}

/** How values are typed: as members of a TypeScript enum (`--enum`), or as literals. */
export type ValueForm = "enum" | "literal";

/** Values that the schema of `base` lists in one form. */
export interface ListedAlternative {
  readonly kind: "listed";
  readonly form: ValueForm;
  readonly values: readonly unknown[];
  /**
   * The values as a set: a place reads whether every other part lists each of its values, so a
   * scan of `values` per read would cost the square of a wide `allOf`.
   */
  readonly valueSet: JsonValueSet;
  /** `additionalProperties: true` on a string enum: other strings are values too. */
  readonly isOpen: boolean;
  readonly base: BaseSchema;
  /** The discriminator owner's enum whose members print the values instead of the base's own. */
  readonly owner?: OwnerEnum;
}

/** Any value of these JSON types, or of any type (`null`): the base lists none. */
export interface AnyValueAlternative {
  readonly kind: "any";
  readonly types: ReadonlySet<string> | null;
}

export type Alternative = ListedAlternative | AnyValueAlternative;
