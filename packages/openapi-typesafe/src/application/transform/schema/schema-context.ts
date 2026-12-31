import type { IrPropertySignature, IrType } from "../../../domain/ir/nodes.js";
import type { SchemaDialect } from "../../../domain/openapi/schema-dialect.js";
import type { SchemaObject } from "../../../domain/openapi/schema-object.js";
import type { OutputFix } from "../../../domain/output-fixes.js";
import type { BaseEnumChoices } from "./base-enum-choices.js";
import type {
  Alternative,
  BaseParts,
  BaseSchema,
  InlineCandidates,
  InlineList,
  VariantSegments,
} from "./base-types.js";
import type { SharedSlots } from "./shared-slots.js";

/**
 * Everything the schema transformer needs from outside, as explicit dependencies (ENGINEERING_PLAN
 * §4.4): options, `$ref` resolution, discriminators, declarations added to the file footer, and the
 * user callbacks. The transformer is pure given these; there is no module-level state.
 */

/** Generator options that change schema output. */
export interface SchemaOptions {
  readonly additionalProperties: boolean;
  readonly alphabetize: boolean;
  readonly arrayLength: boolean;
  /** `--binary-as-blob`: raw binary strings become `Blob`. */
  readonly binaryAsBlob: boolean;
  readonly conditionalEnums: boolean;
  readonly dedupeEnums: boolean;
  readonly defaultNonNullable: boolean;
  readonly emptyObjectsUnknown: boolean;
  readonly enum: boolean;
  readonly enumValues: boolean;
  readonly excludeDeprecated: boolean;
  /** `--fix`: the opt-in output fixes of this run (ADR-021). */
  readonly fixes: ReadonlySet<OutputFix>;
  readonly immutable: boolean;
  readonly propertiesRequiredByDefault: boolean;
  readonly readWriteMarkers: boolean;
  /** Whether keywords next to a `$ref` apply (OpenAPI 3.1 and 3.2) or not (3.0). */
  readonly schemaDialect: SchemaDialect;
}

/**
 * Where the transformer is in the document. `schema` is whatever the caller passed along; it is
 * only handed to user callbacks, as the original does.
 */
export interface SchemaLocation {
  readonly path?: string | undefined;
  readonly schema?: unknown;
}

/** A discriminator object, as far as the transformer reads it. */
export interface Discriminator {
  readonly propertyName: string;
  readonly mapping?: Readonly<Record<string, string>> | undefined;
}

/** The enum of a discriminator owner's property, and the location it is typed at. */
export interface DiscriminatorEnumParent {
  readonly schema: SchemaObject;
  readonly path: string;
  /**
   * The member declares its value with an enum of its own, which stays declared so code that
   * names it keeps compiling; the scan's added enums have none.
   */
  readonly isDeclaredByMember?: boolean;
}

export interface Discriminators {
  /** The discriminator that applies to the schema at this `$ref`, if any. */
  objectAt(ref: string): Discriminator | undefined;
  /** Whether the discriminator property of this `$ref` was already added. */
  isHandled(ref: string): boolean;
  /**
   * With `discriminator-values`: the properties of the discriminators the schema at `ref`
   * inherits besides `objectAt`'s. It redefines them too, so its `allOf` items omit them.
   */
  otherPropertiesAt(ref: string): readonly string[];
  /**
   * With `discriminator-values`: the owner's enum that a member's value narrows, found by
   * the enum schema the discriminator scan added or by the discriminator object of `objectAt`.
   */
  enumParentOf(schema: object): DiscriminatorEnumParent | undefined;
  /**
   * The property schema the document declared where the scan put the enum `schema` of a mapped
   * schema's discriminator property; undefined for any other schema (or an added property).
   */
  replacedPropertyOf(schema: object): unknown;
}

export interface RefResolver {
  resolve(ref: string): unknown;
}

/** `x-enum-varnames` / `x-enum-descriptions` entry of one enum value. */
export interface EnumMemberMetadata {
  readonly name: string | undefined;
  readonly description: string | undefined;
}

export interface EnumDeclarationRequest {
  readonly name: string;
  /** Whether the schema is a component schema itself (`#/components/schemas/Name`). */
  readonly isComponentSchema: boolean;
  readonly values: readonly (string | number)[];
  readonly metadata: readonly EnumMemberMetadata[];
  /**
   * The request only refers to the enum: for an `allOf` item that narrows its base's enum
   * (`baseEnumType`), or for a discriminator member's value (`discriminator-values`). The schema
   * at `name` declares it where it is typed itself, so the request names no shared enum.
   */
  readonly isOwnerReference?: boolean;
  /**
   * The schema is a `prefixItems` (or `items` list) element, typed at its tuple's location: its
   * position in the tuple, which orders the numbers of the names of the tuple's enums.
   */
  readonly tupleIndex?: number;
  /**
   * Where the schema is among the schemas of its location (`SchemaRequest.sharedSlot`); a schema
   * at a shared one has the location, and so `name`, with other schemas that are neither it nor
   * intersected with it. Empty or undefined: the location's own place.
   */
  readonly sharedSlot?: string;
  /**
   * The location the generator's walk of the document types the schema at (a tuple element's is
   * its tuple's), which orders the owners of one name (`WalkRanks`). Undefined where a `$ref`
   * types the schema (`SchemaRequest.isThroughRef`) or the request only refers to the enum.
   */
  readonly walkedAt?: string;
}

export interface EnumValuesRequest {
  readonly name: string;
  readonly type: IrType;
  readonly values: readonly (string | number)[];
  /** A tuple element's position in its tuple (`EnumDeclarationRequest.tupleIndex`). */
  readonly tupleIndex?: number;
  /** Where the walk of the document types the schema (`EnumDeclarationRequest.walkedAt`). */
  readonly walkedAt?: string;
}

/** Declarations the transformer adds once per file, after the main interfaces. */
export interface FooterDeclarations {
  /** Add (or reuse) an enum declaration and return the name it was declared with. */
  addEnum(request: EnumDeclarationRequest): string;
  /** The member names of the enum declared with this name, by value; empty for another name. */
  enumMembers(name: string): ReadonlyMap<string | number, string>;
  /** Add an exported, readonly array of enum values (`--enum-values`). */
  addEnumValues(request: EnumValuesRequest): void;
  /** Make sure the `WithRequired` helper type is declared. */
  requireWithRequired(): void;
  /** Make sure the `PropertyValues` helper type is declared (`unevaluated-properties`). */
  requirePropertyValues(): void;
}

/** A type returned by the `transform` callback; `isOptional` is its `questionToken`. */
export interface CustomType {
  readonly type: IrType;
  readonly isOptional: boolean;
}

/** User callbacks. A callback that is not set returns null. */
export interface SchemaCallbacks {
  transform(schema: unknown, location: SchemaLocation): CustomType | null;
  postTransform(type: IrType, location: SchemaLocation): IrType | null;
  transformProperty(
    property: IrPropertySignature,
    schema: unknown,
    location: SchemaLocation,
  ): IrPropertySignature | null;
}

/**
 * The types a pass writes for schema `$ref`s into other schemas, and the `$ref`s whose type an
 * earlier pass found to be an error (ADR-026). Where the shape model of the document cannot tell
 * whether a pointer type compiles, the written type is checked against the generated types, and
 * a `$ref` whose type surely does not compile gets its target's type in the next pass.
 */
export interface RefPointerChecks {
  /** Whether an earlier pass found the type of this `$ref` to be an error, or to have no value. */
  isInPlace(ref: string): boolean;
  /**
   * Whether the `$ref` is typed in place only because its type has no value: a target with no
   * value either (a `false` schema) keeps that type.
   */
  isNeverRead(ref: string): boolean;
  /** The type this pass wrote for the `$ref`. */
  record(ref: string, type: IrType): void;
}

/**
 * Values an enum or `const` lists that a base at its place does not list (`baseSchemas`): an
 * `allOf` intersects the two, so no value of the schema can be one of them.
 */
export interface NotInheritedEnumValues {
  /** The location of the enum's schema. */
  readonly path: string;
  /** The pointer of the base's enum or values. */
  readonly base: string;
  readonly values: readonly (string | number | null)[];
  /** Both list some value, so the schema is typed by those; else its type is `never`. */
  readonly hasCommonValues: boolean;
}

/** Where the transformer reports enum values that an `allOf` base never admits. */
export interface EnumInheritanceReport {
  reportNotInherited(found: NotInheritedEnumValues): void;
}

/** A schema of the document reached from a pointer by following its `$ref`s (`base-schemas.ts`). */
export interface ResolvedSchemaNode {
  readonly pointer: string;
  readonly node: unknown;
}

/**
 * What the reader of `allOf` bases found for each pointer, once per pass: it meets the same
 * pointers at every place below them, and parsing a pointer is the cost of a deep chain.
 */
export interface BaseReadings {
  /** The schema reached from each pointer; null where there is none. */
  readonly nodes: Map<string, ResolvedSchemaNode | null>;
  /** The discriminator property an `allOf` item that is this `$ref` leaves out; null for none. */
  readonly omittedProperties: Map<string, string | null>;
  /** The parts of each base read at a pointer (`expandedBases`), where they hold at any place. */
  readonly parts: Map<string, BaseParts>;
  /** The parts below each list of parts, by step (`baseSchemasAt`). */
  readonly steps: WeakMap<BaseParts, Map<string, BaseParts>>;
  /** What each base admits at a place (`alternativesOf`); null where it lists no values. */
  readonly alternatives: WeakMap<BaseSchema, readonly Alternative[] | null>;
  /** Whether each list holds a base typed at its own location that is no union variant. */
  readonly fixedBases: WeakMap<BaseParts, boolean>;
  /** The first base of each list that types some values in another form, by values and form. */
  readonly decisions: WeakMap<BaseParts, Map<string, BaseSchema | null>>;
  /** The inline parts of each list (`inlineListOf`). */
  readonly inlineLists: WeakMap<BaseParts, InlineList>;
  /** The candidate of each inline list that decides at a rank no part is later than. */
  readonly endingInlineCandidates: WeakMap<InlineList, Map<string, BaseSchema | null>>;
  /** The inline parts of each list that can type values, by values and form. */
  readonly inlineCandidates: WeakMap<BaseParts, Map<string, InlineCandidates>>;
  /**
   * The union variant parts of each list (`variantGroupsOf`), all or one holder's, by holder;
   * all of them are under a symbol key.
   */
  readonly variantSegments: Map<string | null | symbol, WeakMap<BaseParts, VariantSegments>>;
}

/**
 * Whether a user callback replaced a type in this pass (`transform`, `postTransform`,
 * `transformProperty`). Only then can a base be printed without the enum whose members an
 * `allOf` place took (`BaseEnumChoices`), so only then are the choices settled.
 */
export interface ReplacedTypes {
  record(): void;
  /** Whether a callback replaced any type: without one, every choice keeps its members. */
  hasReplacements(): boolean;
}

export interface SchemaContext {
  readonly options: SchemaOptions;
  readonly refs: RefResolver;
  readonly discriminators: Discriminators;
  readonly footer: FooterDeclarations;
  /** The slots of the enums in `footer`: it tells them apart by their names. */
  readonly slots: SharedSlots;
  readonly callbacks: SchemaCallbacks;
  /** Without it, every pointer type is written as the shape model reads it. */
  readonly pointerChecks?: RefPointerChecks;
  /** Without it, values an `allOf` base never admits are not reported. */
  readonly enumInheritance?: EnumInheritanceReport;
  /** Without it, the reader of `allOf` bases reads each pointer again where it meets it. */
  readonly baseReadings?: BaseReadings;
  /** Without it, no replacement is recorded, and a base's enum member is always kept. */
  readonly replacedTypes?: ReplacedTypes;
  /** Without it, no choice is noted, and a base's enum member is always kept. */
  readonly baseEnumChoices?: BaseEnumChoices;
}
