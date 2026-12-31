import type { Logger } from "../application/ports/logger.js";
import { appendAll } from "../domain/append-all.js";
import { mappingOf } from "../domain/openapi/discriminated-union.js";
import { canonicalRef } from "../domain/openapi/json-pointer.js";
import { FIX, type OutputFix } from "../domain/output-fixes.js";
import { WARNING_CODES, warningText } from "../domain/warnings.js";
import type { DiscriminatorObject, OpenAPI3, SchemaObject } from "../types.js";
import {
  addEnumProperty,
  type DeclaredValues,
  declaredValues,
  type EnumPatch,
  requireDeclared,
} from "./discriminator-enum.js";
import {
  type DiscriminatorOwner,
  type EnumParent,
  enumParentOf,
} from "./discriminator-enum-parent.js";
import { resolveDocumentRef } from "./document-refs.js";

/**
 * The state of the discriminator pre-pass and the in-place patch of a mapped schema: the enum
 * property that the generated union narrows by. Two discriminators of one property may patch one
 * schema; how they combine is the `discriminator-values` fix (ADR-021, roadmap R12).
 */

/** How to scan: the warnings, and the output fixes of the run (ADR-021). */
export interface DiscriminatorScanOptions {
  readonly silent: boolean;
  readonly logger: Logger;
  readonly fixes: ReadonlySet<OutputFix>;
}

/** What the two passes share: the document they patch and what they found so far. */
export interface ScanState extends DiscriminatorScanOptions {
  readonly schema: OpenAPI3;
  readonly objects: Record<string, DiscriminatorObject>;
  /** The schemas that define a discriminator themselves (pass 1), not by inheritance. */
  readonly owners: Set<string>;
  /** The schemas a patch handled, in the order they were handled (`DiscriminatorScan`). */
  readonly refsHandled: string[];
  /** The same schemas as a set: the scan asks for each mapped schema whether it is handled. */
  readonly handledRefs: Set<string>;
  /** The keys of each `mapping` object by canonical target, built when the scan first reads it. */
  readonly mappedValues: WeakMap<Readonly<Record<string, unknown>>, ReadonlyMap<string, string[]>>;
  /** With the fix: the enum added to each schema, by schema and property, so values merge. */
  readonly patchedEnums: Map<string, SchemaObject>;
  /** With the fix: schema-name values, applied after both passes where no mapping names one. */
  readonly inferredPatches: EnumPatch[];
  /** With the fix: schema-name values of other properties (`inheritOtherOwners`). */
  readonly otherInferredPatches: EnumPatch[];
  /** With the fix: the other properties each schema got a value of (`inheritOtherOwners`). */
  readonly otherProperties: Record<string, string[]>;
  /**
   * With `discriminator-values`: a patch of each enum key whose values the schema declares
   * itself; a later owner's other values compose with them (`patchDiscriminatorEnum`).
   */
  readonly declaredPatches: Map<string, EnumPatch>;
  /** With `discriminator-values`: the owner's enum of each added enum, by that enum. */
  readonly enumParents: Map<object, EnumParent>;
  /** The property schema the document declared where an added enum replaced it, by that enum. */
  readonly replacedProperties: Map<object, unknown>;
}

/** Whether `discriminator-values` is on: values of two discriminators merge into one enum. */
export function mergesValues(state: ScanState): boolean {
  return state.fixes.has(FIX.DISCRIMINATOR_VALUES);
}

function patchedSchema(state: ScanState, patch: EnumPatch): SchemaObject | undefined {
  const { silent, logger } = state;
  return resolveDocumentRef<SchemaObject>(state.schema, patch.ref, { silent, logger });
}

/**
 * With `discriminator-values`: the properties the schema at `patch.ref` declares with exactly
 * these values already, so a patch would only repeat them (#2124).
 */
function declarationsOf(state: ScanState, patch: EnumPatch): readonly DeclaredValues[] {
  return declaredValues(patchedSchema(state, patch), patch);
}

/**
 * Declared values take the place of the patch: the property becomes required where it is
 * declared, and with `--enum` each value is a member of the owner's enum, as a patch's would be,
 * so no two of them intersect to `never`.
 */
function useDeclarations(
  state: ScanState,
  patch: EnumPatch,
  declarations: readonly DeclaredValues[],
): void {
  for (const declared of declarations) {
    requireDeclared(declared, patch.discriminator.propertyName);
    recordEnumParent(state, patch, declared.property, true);
  }
  state.declaredPatches.set(enumKey(patch), patch);
}

/**
 * With `discriminator-values`: the enum of the owner's property, for `key`: an enum the scan
 * added, a property a member declares its value with, or a discriminator object that a schema
 * inherited.
 */
export function recordEnumParent(
  state: ScanState,
  owner: DiscriminatorOwner,
  key: object,
  isDeclaredByMember = false,
): void {
  if (!state.fixes.has(FIX.DISCRIMINATOR_VALUES)) {
    return;
  }
  const { silent, logger } = state;
  const parent = enumParentOf(owner, (ref) =>
    resolveDocumentRef(state.schema, ref, { silent, logger }),
  );
  if (parent !== undefined) {
    state.enumParents.set(key, isDeclaredByMember ? { ...parent, isDeclaredByMember } : parent);
  }
}

/** The enum the schema at `patch.ref` gets, or null (with a warning) for another kind of schema. */
function addDiscriminatorEnum(state: ScanState, patch: EnumPatch): SchemaObject | null {
  const result = addEnumProperty(patchedSchema(state, patch), patch);
  if (result === null) {
    warnInvalidMapping(patch, state.logger);
    return null;
  }
  recordEnumParent(state, patch, result.added);
  if (result.replaced !== undefined) {
    state.replacedProperties.set(result.added, result.replaced);
  }
  return result.added;
}

/** One schema and discriminator property; two discriminators of one property share an enum. */
export function enumKey(patch: EnumPatch): string {
  return `${patch.ref}\n${patch.discriminator.propertyName}`;
}

/** With the fix, a second discriminator of the same property adds its values to the first enum. */
function mergeIntoPatchedEnum(state: ScanState, key: string, values: readonly string[]): boolean {
  const patched = state.patchedEnums.get(key);
  if (patched === undefined) {
    return false;
  }
  const merged = patched.enum as unknown[];
  appendAll(
    merged,
    values.filter((value) => !merged.includes(value)),
  );
  return true;
}

/**
 * The patch that adds an enum for the key of `patch`: `patch` itself, or, where an earlier owner's
 * values are declared by the schema (`declaredPatches`), that owner's patch with the values of
 * both, so the values every owner maps to the schema compose whatever the owners' order.
 */
function composedPatch(state: ScanState, key: string, patch: EnumPatch): EnumPatch {
  const declared = state.declaredPatches.get(key);
  if (declared === undefined) {
    return patch;
  }
  const added = patch.values.filter((value) => !declared.values.includes(value));
  return { ...declared, values: [...declared.values, ...added] };
}

/**
 * Add or replace the discriminator enum in the schema at `patch.ref`. Returns false, with a
 * warning, when that schema is neither an `allOf` nor an object schema. Without the fix every
 * patch adds a property, so two discriminators with different values intersect to `never`. With
 * it the values of one property merge into one enum, also with values the schema declares.
 */
export function patchDiscriminatorEnum(state: ScanState, patch: EnumPatch): boolean {
  if (!mergesValues(state)) {
    return addDiscriminatorEnum(state, patch) !== null;
  }
  const key = enumKey(patch);
  if (mergeIntoPatchedEnum(state, key, patch.values)) {
    return true;
  }
  const declarations = declarationsOf(state, patch);
  if (declarations.length > 0) {
    useDeclarations(state, patch, declarations);
    return true;
  }
  const added = addDiscriminatorEnum(state, composedPatch(state, key, patch));
  if (added !== null) {
    state.patchedEnums.set(key, added);
  }
  return added !== null;
}

/** Record a reference as handled, once, in the order references are first handled. */
export function markHandled(state: ScanState, ref: string): void {
  if (!state.handledRefs.has(ref)) {
    state.handledRefs.add(ref);
    state.refsHandled.push(ref);
  }
}

function mappedValuesOf(mapping: Readonly<Record<string, unknown>>): Map<string, string[]> {
  const valuesByTarget = new Map<string, string[]>();
  for (const [value, target] of Object.entries(mapping)) {
    if (typeof target !== "string") {
      continue;
    }
    const ref = canonicalRef(target);
    const values = valuesByTarget.get(ref);
    if (values === undefined) {
      valuesByTarget.set(ref, [value]);
    } else {
      values.push(value);
    }
  }
  return valuesByTarget;
}

/**
 * The mapping keys of `discriminator` that point at the schema at `ref`, in mapping order. The
 * scan asks this for every `allOf` child of an owner, so each mapping is indexed once: the scan
 * patches schemas, never a `mapping`, so the index stays valid for the whole scan.
 */
export function valuesMappedTo(
  state: ScanState,
  discriminator: DiscriminatorObject,
  ref: string,
): string[] {
  const mapping = mappingOf(discriminator);
  if (mapping === null) {
    return [];
  }
  let valuesByTarget = state.mappedValues.get(mapping);
  if (valuesByTarget === undefined) {
    valuesByTarget = mappedValuesOf(mapping);
    state.mappedValues.set(mapping, valuesByTarget);
  }
  return [...(valuesByTarget.get(ref) ?? [])];
}

function warnInvalidMapping(patch: EnumPatch, logger: Logger): void {
  const mapped = `${patch.ref} => ${patch.values.join(", ")}`;
  logger.warn(
    warningText(
      "Discriminator mapping has an invalid schema " +
        "(neither an object schema nor an allOf array): " +
        `${mapped} (Discriminator: ${patch.discriminatorRef})`,
      WARNING_CODES.DISCRIMINATOR_MAPPING_INVALID,
    ),
  );
}
