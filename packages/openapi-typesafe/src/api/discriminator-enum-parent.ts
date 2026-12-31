import { refOfReference } from "../domain/openapi/document-reads.js";
import { appendPointer, parseRefPointer, ROOT_POINTER } from "../domain/openapi/json-pointer.js";
import type { SchemaObject } from "../types.js";
import type { EnumPatch } from "./discriminator-enum.js";

/**
 * The `discriminator-values` fix (#1700). With `--enum`, the enum the scan adds to a member
 * (`petType: "Cat"`) is declared as an enum of its own (`CatPetType`), which is not assignable to
 * the parent's enum (`PetType`). The parent's enum is found here, so the member's property can be
 * typed with its members (`PetType.Cat`).
 */

/** The parent's enum schema and the location it is typed at, which gives the enum its name. */
export interface EnumParent {
  readonly schema: SchemaObject;
  readonly path: string;
  /** The member's value is a property the document declares, with an enum of its own. */
  readonly isDeclaredByMember?: boolean;
}

type ResolveSchemaRef = (ref: string) => unknown;

/** A declared property schema and the location the transformer types it at. */
interface DeclaredProperty {
  readonly property: unknown;
  readonly path: string;
}

const PROPERTIES_KEYWORD = "properties";
/** `components`, `schemas` and the schema name: the segments before the schema's own keywords. */
const ROOT_SEGMENTS = 3;

/** The location a `$ref` is typed at: object properties are nested without `properties`. */
function typedAt(ref: string): string {
  const segments = parseRefPointer(ref);
  const nested = segments.slice(ROOT_SEGMENTS).filter((segment) => segment !== PROPERTIES_KEYWORD);
  return appendPointer(ROOT_POINTER, [...segments.slice(0, ROOT_SEGMENTS), ...nested]);
}

function isSchemaObject(value: unknown): value is SchemaObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The `allOf` items; one that is no list fails where its type is read. */
function allOfItems({ allOf }: SchemaObject): readonly unknown[] {
  return Array.isArray(allOf) ? allOf : [];
}

/** The property `name` of a schema object typed at `ref`. */
function ownProperty(item: SchemaObject, ref: string, name: string): DeclaredProperty | undefined {
  const property = ("properties" in item ? item.properties : undefined)?.[name];
  return property === undefined ? undefined : { property, path: appendPointer(ref, [name]) };
}

/** The property `name` of the schema at `ref`, its own or from an `allOf` item, depth first. */
function declaredProperty(
  ref: string,
  name: string,
  resolve: ResolveSchemaRef,
  visited: Set<string>,
): DeclaredProperty | undefined {
  const schema = resolve(ref);
  if (visited.has(ref) || !isSchemaObject(schema)) {
    return undefined;
  }
  visited.add(ref);
  // An inline `allOf` item is typed at its parent's location, so both share the path.
  for (const item of [schema, ...allOfItems(schema)]) {
    if (!isSchemaObject(item)) {
      continue;
    }
    const found =
      "$ref" in item
        ? declaredProperty(refOfReference(item), name, resolve, visited)
        : ownProperty(item, ref, name);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * A discriminator and the `$ref` of the schema that declares its property; `ref` is the member
 * whose value the discriminator gives, where there is one.
 */
export type DiscriminatorOwner = Pick<EnumPatch, "discriminator" | "discriminatorRef"> &
  Partial<Pick<EnumPatch, "ref">>;

/**
 * The property `name` that the member at `ref` inherits through its `allOf` `$ref`s. Its own
 * keywords and inline items are left out: the scan writes the added value there.
 */
function inheritedProperty(
  ref: string,
  name: string,
  resolve: ResolveSchemaRef,
): DeclaredProperty | undefined {
  const schema = resolve(ref);
  const visited = new Set([ref]);
  for (const item of isSchemaObject(schema) ? allOfItems(schema) : []) {
    const found =
      isSchemaObject(item) && "$ref" in item
        ? declaredProperty(refOfReference(item), name, resolve, visited)
        : undefined;
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * The enum of the property that the discriminator owner declares, if it is one. An owner that
 * declares no such property (a `oneOf` with a mapping) leaves the member's type to the property
 * the member inherits, so that property's enum is the one.
 */
export function enumParentOf(
  patch: DiscriminatorOwner,
  resolve: ResolveSchemaRef,
): EnumParent | undefined {
  const name = patch.discriminator.propertyName;
  const declared =
    declaredProperty(patch.discriminatorRef, name, resolve, new Set()) ??
    (patch.ref === undefined ? undefined : inheritedProperty(patch.ref, name, resolve));
  if (declared === undefined || !isSchemaObject(declared.property)) {
    return undefined;
  }
  const ref = (declared.property as { readonly $ref?: unknown }).$ref;
  const parent =
    typeof ref === "string"
      ? { schema: resolve(ref), path: typedAt(ref) }
      : { schema: declared.property, path: declared.path };
  return isSchemaObject(parent.schema) && Array.isArray(parent.schema.enum)
    ? { schema: parent.schema, path: parent.path }
    : undefined;
}
