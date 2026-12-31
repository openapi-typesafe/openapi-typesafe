import {
  type Document,
  detectSpec,
  getTypes,
  normalizeTypes,
  type Config as RedoclyConfig,
} from "@redocly/openapi-core";
import { HTTP_METHODS } from "../../domain/openapi/path-item-object.js";

/**
 * The node types Redocly walks a document with, changed in two places: a key named like a member
 * of `Object.prototype` has the type of any other key, and an operation without a value has a type
 * of its own. The types are made after the user's config extended them (`extendTypes`), as new
 * objects: Redocly's own, which the user's code may share, stay as they are.
 */

type Styleguide = RedoclyConfig["styleguide"];
export type NodeTypes = ReturnType<Styleguide["extendTypes"]>;
type NodeType = NodeTypes[string];
/** The type of a property as the types write it: a name, a type, a function that gives one. */
type PropertyType = NodeType["properties"][string];
type SpecVersion = Parameters<Styleguide["extendTypes"]>[1];
type TypeFunction = Extract<PropertyType, (...args: never[]) => unknown>;
/** What a type function may give: anything but another function. */
type PlainType = Exclude<PropertyType, TypeFunction>;

/** Under this name `normalizeTypes` gives the type of a key that a node type does not list. */
const UNLISTED_KEY_HOLDER = "UnlistedKeyHolder";

/**
 * The type of a list that Redocly does not read into, as it has no name. Redocly takes the member
 * of `Object.prototype` for the type of a key such as `constructor`, which has none either, so it
 * never failed on what such a list holds.
 */
const UNREAD_LIST = {} as PlainType;

/**
 * What Redocly makes of a type's `additionalProperties`: the type of a key it does not list. Read
 * once, when a document has such a key: Redocly's own copy of the types is not known here.
 */
function unlistedKeyType(type: PropertyType, types: () => NodeTypes): TypeFunction {
  let unlisted: PropertyType;
  let isRead = false;
  return (value, key) => {
    if (!isRead) {
      const holder = { properties: {}, additionalProperties: type } as unknown as NodeType;
      const normalized = normalizeTypes({ ...types(), [UNLISTED_KEY_HOLDER]: holder });
      unlisted = normalized[UNLISTED_KEY_HOLDER]?.additionalProperties as PropertyType;
      isRead = true;
    }
    const given = typeof unlisted === "function" ? unlisted(value, key) : unlisted;
    return given === undefined && Array.isArray(value) ? UNREAD_LIST : given;
  };
}

/**
 * The prototype of a type's properties. Redocly looks up `type.properties[key]`, so a key such as
 * `constructor` finds the member of `Object.prototype`, and Redocly takes that for the key's type:
 * it wrote the schema in place of a `$ref` there, without end for a schema that refers to itself,
 * and failed on `valueOf`. Redocly calls a function it finds with no `this`: a member then gives
 * the type of a key that is not listed. A user's rule calls it on the properties
 * (`type.properties.hasOwnProperty("get")`): it then does what the member of an object does.
 */
function propertiesPrototype(typeOfKey: TypeFunction): object {
  const prototype: object = Object.create(null);
  const members = Object.entries(Object.getOwnPropertyDescriptors(Object.prototype));
  for (const [name, { value: member }] of members as [string, PropertyDescriptor][]) {
    const value = function (this: unknown, ...args: Parameters<TypeFunction>): unknown {
      // `__proto__` is no method, so no rule calls it.
      const isKeyRead = this === undefined || typeof member !== "function";
      return isKeyRead ? typeOfKey(...args) : Reflect.apply(member, this, args);
    };
    // Writable: a type of the user may list a key of this name, which Redocly assigns to a copy.
    Object.defineProperty(prototype, name, { value, writable: true });
  }
  return prototype;
}

function isNamed(type: PlainType): type is NodeType & { readonly name: string } {
  return typeof (type as { name?: unknown } | null | undefined)?.name === "string";
}

/** The node types of one document, each with its properties looked up among those it lists. */
class OwnKeyedTypes {
  readonly all: NodeTypes;

  constructor(types: NodeTypes) {
    const entries = Object.entries(types);
    this.all = Object.fromEntries(entries.map(([name, type]) => [name, this.#nodeType(type)]));
  }

  /** The fields a type does not have stay missing: a type of a list only has `items`. */
  #nodeType(type: NodeType): NodeType {
    const listed = Object.entries(type.properties ?? {}).map(([key, value]) => [
      key,
      this.#propertyType(value),
    ]);
    const unlisted = this.#propertyType(type.additionalProperties);
    const prototype = propertiesPrototype(unlistedKeyType(unlisted, () => this.all));
    const changed: NodeType = {
      ...type,
      // Redocly copies the entries by assignment, which makes this one the copy's prototype.
      properties: Object.fromEntries([["__proto__", prototype], ...listed]),
    };
    if (type.additionalProperties) {
      changed.additionalProperties = unlisted;
    }
    if (type.items) {
      changed.items = this.#propertyType(type.items as PropertyType) as NodeType["items"];
    }
    return changed;
  }

  /** A property's type, with every node type in it changed; a name or a scalar stays. */
  #propertyType(type: PropertyType): PropertyType {
    return typeof type === "function"
      ? (value, key) => this.#plainType(type(value, key))
      : this.#plainType(type);
  }

  #plainType(type: PlainType): PlainType {
    if (isNamed(type)) {
      return this.#nodeType(type);
    }
    const target = (type as { directResolveAs?: PlainType } | null | undefined)?.directResolveAs;
    if (!target) {
      return type;
    }
    return { ...(type as object), directResolveAs: this.#plainType(target) } as PlainType;
  }
}

/** Redocly's name of a path item's type. */
export const PATH_ITEM_TYPE = "PathItem";

/** Ends the name of the type of an empty operation, which no rule visits by its name. */
const EMPTY_TYPE_SUFFIX = " (empty)";

/** A message of the `struct` rule that names the type of an empty operation, as Redocly has it. */
export function withoutEmptyTypeNames(message: string): string {
  return message.replaceAll(`${EMPTY_TYPE_SUFFIX}\``, "`");
}

function emptyTypeOf(type: PlainType): PlainType {
  const name = typeof type === "string" ? type : isNamed(type) ? type.name : undefined;
  const empty = { name: `${name}${EMPTY_TYPE_SUFFIX}`, properties: {} };
  return name === undefined ? type : (empty as unknown as NodeType);
}

/** The operations of a document that have no value: `null` itself, and `$ref`s that lead to it. */
export type EmptyOperations = ReadonlySet<unknown>;

/**
 * An operation without a value (`get:`) gets a type of its own, which no rule for operations
 * visits: YAML's null means that there is no operation, and such a rule reads a field of it and
 * throws a `TypeError` (`operation-operationId-unique`, which the default config turns on). Any
 * other operation keeps the type it has, which may be the user's.
 */
function withEmptyOperations(types: NodeTypes, empty: EmptyOperations): NodeTypes {
  const pathItem = types[PATH_ITEM_TYPE];
  if (pathItem === undefined || empty.size === 0) {
    return types;
  }
  const declared = Object.entries(pathItem.properties ?? {});
  const operations = declared
    .filter(([key]) => (HTTP_METHODS as readonly string[]).includes(key))
    .map(([method, type]): [string, PropertyType] => [
      method,
      (value, key) => {
        const given = typeof type === "function" ? type(value, key) : type;
        return empty.has(value) ? emptyTypeOf(given) : given;
      },
    ]);
  const properties = { ...pathItem.properties, ...Object.fromEntries(operations) };
  return { ...types, [PATH_ITEM_TYPE]: { ...pathItem, properties } };
}

/** The user's lint config, unchanged, behind one that gives Redocly the types of this module. */
function withDocumentTypes(styleguide: Styleguide, empty: EmptyOperations): Styleguide {
  return Object.create(styleguide, {
    extendTypes: {
      value: (types: NodeTypes, version: SpecVersion) =>
        new OwnKeyedTypes(withEmptyOperations(styleguide.extendTypes(types, version), empty)).all,
    },
  });
}

/** The types Redocly walks a document with, under a lint config of the loader. */
export function walkTypesOf(document: Document, styleguide: Styleguide) {
  const version = detectSpec(document.parsed);
  const types = normalizeTypes(styleguide.extendTypes(getTypes(version), version), styleguide);
  const { Root: rootType, SpecExtension: specExtension } = types;
  if (rootType === undefined || specExtension === undefined) {
    // Redocly gives every spec version both types; a missing one is a Redocly change to port.
    throw new Error(`Redocly has no Root or SpecExtension type for ${version}`);
  }
  return { version, types, rootType, specExtension };
}

/** The user's Redocly config, as the loader gives it to Redocly for a document. */
export function documentConfigOf(
  redoc: RedoclyConfig,
  empty: EmptyOperations = new Set(),
): RedoclyConfig {
  const styleguide = withDocumentTypes(redoc.styleguide, empty);
  return Object.create(redoc, { styleguide: { value: styleguide } });
}
