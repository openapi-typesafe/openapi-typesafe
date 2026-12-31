import type { Config as RedoclyConfig } from "@redocly/openapi-core";
import { HTTP_METHODS } from "../../domain/openapi/path-item-object.js";

/**
 * The node types Redocly walks a document with, changed in two places: a key named like a member
 * of `Object.prototype` has the type of any other key, and an operation without a value has a type
 * of its own. The types are made after the user's config extended them (`extendTypes`), as new
 * objects: Redocly's own, which the user's code may share, stay as they are.
 */

type Styleguide = RedoclyConfig["styleguide"];
type NodeTypes = ReturnType<Styleguide["extendTypes"]>;
type NodeType = NodeTypes[string];
/** The type of a property as the types write it: a name, a type, a function that gives one. */
type PropertyType = NodeType["properties"][string];
type SpecVersion = Parameters<Styleguide["extendTypes"]>[1];

/**
 * Redocly looks up `type.properties[key]` in an object it builds with one assignment per entry,
 * so a key such as `constructor` finds the member of `Object.prototype`, and Redocly takes that
 * for the key's type: it wrote the schema in place of a `$ref` there, without end for a schema that
 * refers to itself, and failed on `valueOf`. The assignment `properties["__proto__"] = null` gives
 * the built object no prototype, so no key finds anything the types do not list.
 */
const NO_PROTOTYPE: Readonly<Record<string, never>> = Object.fromEntries([
  ["__proto__", null as never],
]);

/** What a type function may give: anything but another function. */
type PlainType = Exclude<PropertyType, (...args: never[]) => unknown>;

function isNamed(type: PlainType): type is NodeType {
  return typeof (type as { name?: unknown } | null | undefined)?.name === "string";
}

function ownKeyedPlain(type: PlainType): PlainType {
  return isNamed(type) ? ownKeyedType(type) : type;
}

/** A property's type, with every node type in it changed; a name or a scalar stays. */
function ownKeyed(type: PropertyType): PropertyType {
  return typeof type === "function"
    ? (value, key) => ownKeyedPlain(type(value, key))
    : ownKeyedPlain(type);
}

/** The node type, whose properties are looked up among those it lists. */
function ownKeyedType(type: NodeType): NodeType {
  const listed = Object.entries(type.properties).map(([key, value]) => [key, ownKeyed(value)]);
  return {
    ...type,
    properties: { ...NO_PROTOTYPE, ...Object.fromEntries(listed) },
    additionalProperties: ownKeyed(type.additionalProperties),
    items: ownKeyed(type.items as PropertyType) as NodeType["items"],
  };
}

/** Redocly's name of a path item's type, and of the type of its operations. */
const PATH_ITEM_TYPE = "PathItem";
const OPERATION_TYPE = "Operation";

/** Shown by the `struct` rule, for a config that turns it on: `Expected type ... but got null`. */
const EMPTY_OPERATION_TYPE = { name: "Operation (empty)", properties: {} };

const operationTypeOf = (value: unknown) =>
  value === null ? EMPTY_OPERATION_TYPE : OPERATION_TYPE;

/**
 * An operation without a value (`get:`) gets a type of its own, which no rule for operations
 * visits: YAML's null means that there is no operation, and such a rule reads a field of it and
 * throws a `TypeError` (`operation-operationId-unique`, which the default config turns on).
 */
function withEmptyOperations(types: NodeTypes): NodeTypes {
  const pathItem = types[PATH_ITEM_TYPE];
  if (pathItem === undefined) {
    // Redocly gives every OpenAPI version this type; a missing one is a Redocly change to port.
    throw new Error("Redocly has no PathItem type");
  }
  const operations = Object.fromEntries(HTTP_METHODS.map((method) => [method, operationTypeOf]));
  const properties = { ...pathItem.properties, ...operations };
  return { ...types, [PATH_ITEM_TYPE]: { ...pathItem, properties } };
}

function documentTypesOf(types: NodeTypes): NodeTypes {
  const entries = Object.entries(withEmptyOperations(types));
  return Object.fromEntries(entries.map(([name, type]) => [name, ownKeyedType(type)]));
}

/** The user's lint config, unchanged, behind one that gives Redocly the types of this module. */
function withDocumentTypes(styleguide: Styleguide): Styleguide {
  return Object.create(styleguide, {
    extendTypes: {
      value: (types: NodeTypes, version: SpecVersion) =>
        documentTypesOf(styleguide.extendTypes(types, version)),
    },
  });
}

/** The user's Redocly config, as the loader gives it to Redocly. */
export function documentConfigOf(redoc: RedoclyConfig): RedoclyConfig {
  return Object.create(redoc, { styleguide: { value: withDocumentTypes(redoc.styleguide) } });
}
