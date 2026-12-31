import type { Logger } from "../application/ports/logger.js";
import { isUnionMember, mappingOf, unionAt } from "../domain/openapi/discriminated-union.js";
import {
  EXPECTED,
  objectAt,
  objectListAt,
  refOfReference,
} from "../domain/openapi/document-reads.js";
import { type PathReader, walkDocumentObjects } from "../domain/openapi/document-walk.js";
import { appendPointer, canonicalRef, ROOT_POINTER } from "../domain/openapi/json-pointer.js";
import { FIX } from "../domain/output-fixes.js";
import type {
  DiscriminatorObject,
  GeneratorOptions,
  OpenAPI3,
  ReferenceObject,
  SchemaObject,
} from "../types.js";
import { defaultLogger } from "./default-ports.js";
import type { EnumPatch } from "./discriminator-enum.js";
import type { EnumParent } from "./discriminator-enum-parent.js";
import { applyOtherInferredPatches, inheritOtherOwners } from "./discriminator-other-owners.js";
import {
  type DiscriminatorScanOptions,
  enumKey,
  markHandled,
  mergesValues,
  patchDiscriminatorEnum,
  recordEnumParent,
  type ScanState,
  valuesMappedTo,
} from "./discriminator-patch.js";
import { resolveDocumentRef } from "./document-refs.js";

/**
 * The inherited discriminator pre-pass. It finds every discriminator in the bundled document and
 * patches the mapped schemas in place with a required enum property, so that TypeScript can narrow
 * the generated union. The behavior and the warning text match the original `scanDiscriminators`.
 */

type DiscriminatorMapping = Record<string, { inferred?: string; defined?: string[] }>;

/** The schema name at the end of each `oneOf` `$ref` is the inferred discriminator value. */
function inferredMapping(schema: object): DiscriminatorMapping {
  const oneOf = objectListAt<SchemaObject | ReferenceObject>(schema, "oneOf", EXPECTED.SCHEMA);
  const mapping: DiscriminatorMapping = {};
  for (const item of oneOf) {
    if (!("$ref" in item)) {
      continue;
    }
    // The value is the name as the `$ref` writes it, as in the original.
    const written = refOfReference(item);
    const value = written.split("/").pop();
    const ref = canonicalRef(written);
    if (value) {
      mapping[ref] = { ...mapping[ref], inferred: value };
    }
  }
  return mapping;
}

/** Values defined in `discriminator.mapping` replace inferred ones for the same schema. */
function addDefinedMapping(
  mapping: DiscriminatorMapping,
  defined: Readonly<Record<string, unknown>>,
): void {
  for (const [mappedValue, target] of Object.entries(defined)) {
    // A value that is no text names no schema.
    if (typeof target !== "string" || target === "") {
      continue;
    }
    const mappedRef = canonicalRef(target);
    if (!mapping[mappedRef]?.defined) {
      mapping[mappedRef] = { defined: [] };
    }
    mapping[mappedRef].defined?.push(mappedValue);
  }
}

function patchMappedSchemas(
  state: ScanState,
  mapping: DiscriminatorMapping,
  discriminator: Omit<EnumPatch, "ref" | "values">,
): void {
  for (const [ref, { inferred, defined }] of Object.entries(mapping)) {
    const isSkipped = !mergesValues(state) && state.handledRefs.has(ref);
    if (isSkipped || (!inferred && !defined)) {
      continue;
    }
    // A defined value wins: the schema name may not be the value the API sends.
    const values = defined ?? [inferred as string];
    if (mergesValues(state) && defined === undefined) {
      // A mapping found later, in this pass or the next, may name the schema.
      state.inferredPatches.push({ ...discriminator, ref, values });
    } else if (patchDiscriminatorEnum(state, { ...discriminator, ref, values })) {
      markHandled(state, ref);
    }
  }
}

/** Pass 1: collect a discriminator; patch the schemas of a discriminator + `oneOf`. */
function collectDiscriminator(
  state: ScanState,
  value: Record<string, unknown>,
  path: PathReader,
): boolean {
  const discriminator = value.discriminator as DiscriminatorObject | undefined;
  if (!discriminator?.propertyName) {
    return false;
  }
  const discriminatorRef = appendPointer(ROOT_POINTER, path());
  state.objects[discriminatorRef] = discriminator;
  state.owners.add(discriminatorRef);
  if (!Array.isArray(value.oneOf)) {
    return true;
  }
  const mapping = inferredMapping(value);
  addDefinedMapping(mapping, mappingOf(discriminator) ?? {});
  patchMappedSchemas(state, mapping, { discriminator, discriminatorRef });
  return true;
}

/**
 * Whether the schema at `ref` takes the discriminator of its `allOf` parent at `parentRef`. With
 * `allof-discriminated-union`, a schema that `allOf`s a discriminated union that does not contain
 * it is that union, not one of its members, so it gets no value of its own (#1464, #1690). A
 * schema that the union's mapping names is a member.
 */
function inheritsDiscriminator(state: ScanState, parentRef: string, ref: string): boolean {
  if (!state.fixes.has(FIX.ALLOF_DISCRIMINATED_UNION)) {
    return true;
  }
  const resolve = (target: string) => resolveDocumentRef(state.schema, target, state);
  const union = unionAt(parentRef, resolve);
  return union === undefined || isUnionMember(union, ref, resolve);
}

/**
 * The schema at `ref` inherits `discriminator`. With `discriminator-values`, a schema that
 * defines a discriminator keeps it: the inherited one replaced its mapping, so the members walked
 * after this schema got their schema name instead of the mapped value (#2200). `ownerRef` is the
 * schema that declares the discriminator property, whose enum `--enum` values use (#1700).
 */
function recordInherited(
  state: ScanState,
  ref: string,
  discriminator: DiscriminatorObject,
  ownerRef: string,
): void {
  if (state.fixes.has(FIX.DISCRIMINATOR_VALUES) && state.owners.has(ref)) {
    return;
  }
  const inherited = { ...discriminator };
  state.objects[ref] = inherited;
  recordEnumParent(state, { discriminator, discriminatorRef: ownerRef }, inherited);
}

/**
 * An `allOf` item that is a `$ref` to a discriminator owner: the schema at `ref` inherits the
 * discriminator, and gets its enum when the parent's mapping names it. Returns false when the
 * `$ref` owns no discriminator, which ends the scan of this `allOf` (as in the original).
 */
function inheritFromRef(state: ScanState, parentRef: string, ref: string): boolean {
  const discriminator = state.objects[parentRef];
  if (!discriminator) {
    return false;
  }
  const values = valuesMappedTo(state, discriminator, ref);
  const patch = { ref, values, discriminator, discriminatorRef: parentRef };
  if (values.length > 0 && patchDiscriminatorEnum(state, patch)) {
    markHandled(state, ref);
  }
  if (inheritsDiscriminator(state, parentRef, ref)) {
    recordInherited(state, ref, discriminator, parentRef);
    if (mergesValues(state)) {
      inheritOtherOwners(state, parentRef, ref);
    }
  }
  return true;
}

/** Pass 2: a schema whose `allOf` holds a discriminator, or a `$ref` to one, inherits it. */
function inheritDiscriminators(
  state: ScanState,
  value: Record<string, unknown>,
  path: PathReader,
): boolean {
  if (!Array.isArray(value.allOf)) {
    return false;
  }
  const ref = appendPointer(ROOT_POINTER, path());
  for (const index of value.allOf.keys()) {
    // One by one: the scan may end before the last item, which is then not read.
    const item = objectAt<SchemaObject | ReferenceObject>(value.allOf, index, EXPECTED.SCHEMA);
    if ("$ref" in item) {
      if (!inheritFromRef(state, canonicalRef(refOfReference(item)), ref)) {
        break;
      }
    } else if (item.discriminator?.propertyName) {
      // The inline item is typed at the schema's own location.
      recordInherited(state, ref, item.discriminator, ref);
    }
  }
  return true;
}

/** The discriminators of a bundled document, after patching the mapped schemas in place. */
export interface DiscriminatorScan {
  objects: Record<string, DiscriminatorObject>;
  refsHandled: string[];
  /** With `discriminator-values`: the owner's enum of each enum the scan added. */
  enumParents: ReadonlyMap<object, EnumParent>;
  /** With `discriminator-values`: the properties of the other discriminators a schema inherits. */
  otherProperties: Readonly<Record<string, readonly string[]>>;
  /** The property schema each added enum replaced in the document (`Discriminators`). */
  replacedProperties: ReadonlyMap<object, unknown>;
}

/**
 * With the fix: a schema-name value, only for a schema and property that no mapping gave a value.
 * Every enum patched so far came from a mapping, since schema-name values wait for this step.
 */
function applyInferredPatches(state: ScanState): void {
  // A value that a schema declares itself came from a mapping as well.
  const mapped = new Set([...state.patchedEnums.keys(), ...state.declaredPatches.keys()]);
  for (const patch of state.inferredPatches) {
    if (!mapped.has(enumKey(patch)) && patchDiscriminatorEnum(state, patch)) {
      markHandled(state, patch.ref);
    }
  }
  applyOtherInferredPatches(state, mapped);
}

/** Find every discriminator in `schema`; warnings go to `logger` unless `silent`. */
export function findDiscriminators(
  schema: OpenAPI3,
  options: DiscriminatorScanOptions,
): DiscriminatorScan {
  const state: ScanState = {
    ...options,
    schema,
    objects: {},
    owners: new Set(),
    refsHandled: [],
    handledRefs: new Set(),
    mappedValues: new WeakMap(),
    patchedEnums: new Map(),
    inferredPatches: [],
    otherInferredPatches: [],
    otherProperties: {},
    declaredPatches: new Map(),
    enumParents: new Map(),
    replacedProperties: new Map(),
  };
  walkDocumentObjects(schema, (value, path) => collectDiscriminator(state, value, path));
  // A second pass, because an `allOf` may name a discriminator that is defined later.
  walkDocumentObjects(schema, (value, path) => inheritDiscriminators(state, value, path));
  applyInferredPatches(state);
  const { objects, refsHandled, enumParents, otherProperties, replacedProperties } = state;
  return { objects, refsHandled, enumParents, otherProperties, replacedProperties };
}

/**
 * Return a key–value map of discriminator objects found in a schema. Warnings go to `logger`;
 * without one, to the default terminal logger, as the original did.
 * @deprecated Kept for 1.x; removed in 2.0 (ADR-004, decision 9).
 */
export function scanDiscriminators(
  schema: OpenAPI3,
  options: GeneratorOptions,
  logger: Logger = defaultLogger(options.silent ?? false),
): DiscriminatorScan {
  const silent = options.silent ?? false;
  return findDiscriminators(schema, { silent, logger, fixes: new Set() });
}
