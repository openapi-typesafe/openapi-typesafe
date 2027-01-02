import * as fc from "fast-check";
import ts from "typescript";
import type { GeneratorOptions, OpenAPITSIrOptions } from "../../src/index.js";
import { HOLDERS, type Holder, placed } from "./enum-base-holders.js";

/**
 * The cases of the seeded `--enum` base property (`enum-base-values-property.test.ts`): a base
 * `Pet.mode` and a value `mode` next to it in an `allOf` (held where `holder` puts it, see
 * `enum-base-holders.ts`), and the values both parts admit as
 * each prints alone (the oracle). With `variants`, the value is next to a `oneOf` of two variants
 * that share the base instead, in either order; the second narrows the base to values the base
 * lists, so the variants together admit what the base admits and the oracle stays the same.
 * `baseHolder` puts the base in a component of its own, an array's `items` or a `$defs` entry:
 * a `$ref` to the last two prints as an indexed access (`NonNullable<...>[number]`). Callbacks
 * change what the base prints, so the oracle reads the base as the callback leaves it.
 */

export const VALUES = ["a", "b", "c"] as const;
type Value = (typeof VALUES)[number];

type Version = "3.0" | "3.1";
type BaseForm = "inline" | "ref" | "all-of-enum" | "nullable-union" | "nullable-wrapper";
type WrapperKeyword = "allOf" | "oneOf" | "anyOf";
type ValueForm = "const" | "enum" | "nullable-enum";
type Variants = "none" | "forward" | "backward";
type BaseHolder = "component" | "items" | "defs";
type Callback =
  | "none"
  | "component"
  | "whole-base"
  | "post-transform"
  | "property"
  | "wrap"
  | "nullable-all"
  | "partial"
  | "legacy-same"
  | "legacy-replace";

export interface Case {
  readonly version: Version;
  readonly baseForm: BaseForm;
  readonly wrapper: WrapperKeyword;
  readonly valueForm: ValueForm;
  readonly value: Value;
  readonly isDeprecated: boolean;
  readonly excludeDeprecated: boolean;
  readonly nullableEnums: boolean;
  readonly callback: Callback;
  readonly holder: Holder;
  readonly variants: Variants;
  readonly baseHolder: BaseHolder;
}

const PLAIN_FORMS: readonly BaseForm[] = ["inline", "ref", "all-of-enum"];
const NULLABLE_FORMS: readonly BaseForm[] = ["nullable-union", "nullable-wrapper"];
const BASE_FORMS: readonly BaseForm[] = [...PLAIN_FORMS, ...NULLABLE_FORMS];
const CALLBACKS: readonly Callback[] = [
  "none",
  "component",
  "whole-base",
  "post-transform",
  "property",
  "wrap",
  "nullable-all",
  "partial",
  "legacy-same",
  "legacy-replace",
];

export const CASE: fc.Arbitrary<Case> = fc.record({
  version: fc.constantFrom<Version>("3.0", "3.1"),
  baseForm: fc.constantFrom(...BASE_FORMS),
  wrapper: fc.constantFrom<WrapperKeyword>("allOf", "oneOf", "anyOf"),
  valueForm: fc.constantFrom<ValueForm>("const", "enum", "nullable-enum"),
  value: fc.constantFrom(...VALUES),
  isDeprecated: fc.boolean(),
  excludeDeprecated: fc.boolean(),
  nullableEnums: fc.boolean(),
  callback: fc.constantFrom(...CALLBACKS),
  holder: fc.constantFrom(...HOLDERS),
  variants: fc.constantFrom<Variants>("none", "forward", "backward"),
  baseHolder: fc.constantFrom<BaseHolder>("component", "items", "defs"),
});

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const enumOf = () => ({ type: "string", enum: [...VALUES] });
const SCHEMAS = "#/components/schemas";

/** Where the base is, as a `$ref` names it and as callbacks see its path. */
interface BasePlace {
  readonly pointer: string;
  readonly path: string;
}

function basePlace({ baseHolder }: Case): BasePlace {
  switch (baseHolder) {
    case "component":
      return { pointer: `${SCHEMAS}/Pet`, path: `${SCHEMAS}/Pet` };
    case "items":
      return { pointer: `${SCHEMAS}/Box/properties/list/items`, path: `${SCHEMAS}/Box/list` };
    case "defs":
      return { pointer: `${SCHEMAS}/Box/$defs/Pet`, path: `${SCHEMAS}/Box/$defs/Pet` };
  }
}

/** The schemas that hold the base where `baseHolder` puts it. */
function baseSchemas({ baseHolder }: Case, pet: unknown): Record<string, unknown> {
  switch (baseHolder) {
    case "component":
      return { Pet: pet };
    case "items":
      return { Box: { type: "object", properties: { list: { type: "array", items: pet } } } };
    case "defs":
      return { Box: { type: "object", $defs: { Pet: pet } } };
  }
}
const PET_MODE = `${SCHEMAS}/PetMode`;
export const LITERALS_TEXT = VALUES.map((value) => JSON.stringify(value)).join(" | ");
const LITERALS_RAW = { kind: "raw", text: LITERALS_TEXT } as const;
const NUMBER_KEYWORD = { kind: "keyword", keyword: "number" } as const;

/** A nullable union or wrapper, as each version writes it: `nullable` (3.0), `type: null` (3.1). */
function nullableOf(keyword: WrapperKeyword, items: readonly unknown[], version: Version) {
  if (version === "3.0") {
    return { [keyword]: items, nullable: true };
  }
  return { anyOf: [...items, { type: "null" }] };
}

function baseMode({ baseForm, wrapper, version }: Case): Record<string, unknown> {
  switch (baseForm) {
    case "inline":
      return enumOf();
    case "ref":
      return ref("PetMode");
    case "all-of-enum":
      return { allOf: [ref("PetMode")], enum: [...VALUES] };
    case "nullable-union":
      return nullableOf("oneOf", [enumOf()], version);
    case "nullable-wrapper":
      return nullableOf(wrapper, [ref("PetMode")], version);
  }
}

function valueMode({ valueForm, value, version }: Case): Record<string, unknown> {
  switch (valueForm) {
    case "const":
      return { const: value };
    case "enum":
      return { type: "string", enum: [value] };
    case "nullable-enum":
      return version === "3.0"
        ? { type: "string", nullable: true, enum: [value, null] }
        : { type: ["string", "null"], enum: [value, null] };
  }
}

/** The two variants that share the base: one is the base alone, one narrows it further. */
function variantsOf(sample: Case): Record<string, unknown> {
  const pet = { $ref: basePlace(sample).pointer };
  const narrower = { properties: { mode: { type: "string", enum: ["a", "b"] } } };
  return { First: { allOf: [pet] }, Second: { allOf: [pet, narrower] } };
}

/** The schema that narrows the base: an `allOf` with it, or a `oneOf` of variants sharing it. */
function narrowing(sample: Case, own: Record<string, unknown>): Record<string, unknown> {
  switch (sample.variants) {
    case "none":
      return { allOf: [{ $ref: basePlace(sample).pointer }, own] };
    case "forward":
      return { oneOf: [ref("First"), ref("Second")], ...own };
    case "backward":
      return { oneOf: [ref("Second"), ref("First")], ...own };
  }
}

/** The document of a case. */
export function documentOf(sample: Case): Record<string, unknown> {
  const mode = { ...baseMode(sample), deprecated: sample.isDeprecated || undefined };
  const own = { type: "object", properties: { mode: valueMode(sample) } };
  const held = placed(sample.holder, narrowing(sample, own));
  const schemas = {
    PetMode: enumOf(),
    ...baseSchemas(sample, { type: "object", properties: { mode, name: { type: "string" } } }),
    ...(sample.variants === "none" ? {} : variantsOf(sample)),
    ...held.schemas,
  };
  const info = { title: "t", version: "1" };
  const openapi = sample.version === "3.0" ? "3.0.3" : "3.1.0";
  return { openapi, info, paths: held.paths, components: { schemas, ...held.components } };
}

/** Whether the document's type of the base has no `mode`: `--exclude-deprecated` drops it. */
function isModeDropped(sample: Case): boolean {
  return sample.isDeprecated && sample.excludeDeprecated;
}

function literalUnion(): ts.TypeNode {
  const { factory } = ts;
  const literals = VALUES.map((value) => {
    const text = factory.createStringLiteral(value);
    return factory.createLiteralTypeNode(text);
  });
  return ts.factory.createUnionTypeNode(literals);
}

/** The callbacks that print the base otherwise (IR ones), or not at all. */
function irCallbacksOf(sample: Case): Partial<OpenAPITSIrOptions> {
  const PET = basePlace(sample).path;
  switch (sample.callback) {
    case "post-transform":
      return {
        postTransform: (type, meta) => (meta.path === `${PET}/mode` ? LITERALS_TEXT : type),
      };
    case "property":
      return {
        transformProperty: (property, _schema, meta) =>
          meta.path === `${PET}/mode` ? { ...property, type: LITERALS_RAW } : undefined,
      };
    case "wrap":
      return {
        postTransform: (type, meta) =>
          meta.path === PET ? { kind: "reference", name: "Readonly", typeArguments: [type] } : type,
      };
    case "nullable-all":
      return {
        postTransform: (type, meta) =>
          meta.path?.split("/").length === 4
            ? { kind: "union", types: [type, { kind: "keyword", keyword: "null" }] }
            : type,
      };
    case "partial":
      return {
        transformProperty: (property, _schema, meta) =>
          meta.path === `${PET}/name` ? { ...property, type: NUMBER_KEYWORD } : undefined,
      };
    default:
      return { transform: (_schema, meta) => transformedText(sample, meta.path) };
  }
}

/** The text a `transform` callback returns at `path`, for the cases that replace by `transform`. */
function transformedText(sample: Case, path: string | undefined): string | undefined {
  if (sample.callback === "component" && path === PET_MODE) {
    return LITERALS_TEXT;
  }
  if (sample.callback !== "whole-base" || path !== basePlace(sample).path) {
    return undefined;
  }
  // A replaced base keeps the document's properties: one that adds a dropped `mode` back
  // contradicts the document, and the generator cannot know of it.
  const object = isModeDropped(sample) ? "{ name?: string }" : `{ mode?: ${LITERALS_TEXT} }`;
  // The path of `items` is its array's: the callback replaces the whole array.
  return sample.baseHolder === "items" ? `${object}[]` : object;
}

/** The run options of a case: legacy callbacks get TypeScript nodes, the others IR. */
export function optionsOf(sample: Case): GeneratorOptions {
  const base = {
    silent: true,
    enum: true,
    excludeDeprecated: sample.excludeDeprecated,
    fix: sample.nullableEnums ? ["nullable-enums"] : [],
  };
  if (sample.callback === "legacy-same") {
    return { ...base, postTransform: (node: ts.TypeNode) => node } as GeneratorOptions;
  }
  if (sample.callback === "legacy-replace") {
    const postTransform = (node: ts.TypeNode, meta: { path?: string }) =>
      meta.path === PET_MODE ? literalUnion() : node;
    return { ...base, postTransform } as GeneratorOptions;
  }
  return { ...base, irCallbacks: true, ...irCallbacksOf(sample) } as GeneratorOptions;
}

/** The values a part admits as it prints alone; `null` in `values` for null. */
interface Admitted {
  readonly values: readonly (Value | null)[];
}

function ownAdmitted(sample: Case): Admitted {
  const nulls = sample.valueForm === "nullable-enum" ? [null] : [];
  return { values: [sample.value, ...nulls] };
}

/** Whether the base form's own type admits `null`: a nullable union or wrapper. */
function isBaseNullable(sample: Case): boolean {
  return sample.baseForm === "nullable-union" || sample.baseForm === "nullable-wrapper";
}

/** What `Pet.mode` admits once the callback ran; null for any value (no `mode` at all). */
function baseAdmitted(sample: Case): Admitted | null {
  if (isModeDropped(sample)) {
    return null;
  }
  const replacesMode = ["whole-base", "post-transform", "property"].includes(sample.callback);
  // `PetMode | null` reaches the base through its `$ref`; the other forms print it themselves.
  const isMadeNullable = sample.callback === "nullable-all" && sample.baseForm === "ref";
  const isNullable = !replacesMode && (isBaseNullable(sample) || isMadeNullable);
  return { values: [...VALUES, ...(isNullable ? [null] : [])] };
}

/** The callbacks that leave the base's enum printed where the base prints it. */
const ENUM_KEEPING_CALLBACKS: readonly Callback[] = ["none", "wrap", "nullable-all", "partial"];
/** The callbacks that print `PetMode` as literals, and the base forms that `$ref` it. */
const ENUM_REPLACING_CALLBACKS: readonly Callback[] = ["component", "legacy-replace"];
const PET_MODE_FORMS: readonly BaseForm[] = ["ref", "all-of-enum", "nullable-wrapper"];

/**
 * Whether `Cat.mode` must type its value by the base's members alone, with no literal next to
 * them: the base prints its enum (no callback replaced it), so the literal adds nothing.
 */
export function isMembersOnly(sample: Case): boolean {
  const isEnumKept =
    ENUM_KEEPING_CALLBACKS.includes(sample.callback) ||
    (ENUM_REPLACING_CALLBACKS.includes(sample.callback) && !PET_MODE_FORMS.includes(sample.baseForm));
  return isEnumKept && !isModeDropped(sample);
}

/** The values both parts admit: what `Cat.mode` must admit, no more and no less. */
export function expectedOf(sample: Case): Admitted {
  const own = ownAdmitted(sample);
  const base = baseAdmitted(sample);
  if (base === null) {
    return own;
  }
  return { values: own.values.filter((value) => base.values.includes(value)) };
}
