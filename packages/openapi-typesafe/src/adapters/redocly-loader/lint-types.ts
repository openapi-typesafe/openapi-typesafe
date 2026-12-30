import { detectSpec, getTypes, type lintDocument } from "@redocly/openapi-core";
import { HTTP_METHODS } from "../../domain/openapi/path-item-object.js";

type LintTypes = Exclude<Parameters<typeof lintDocument>[0]["customTypes"], undefined>;

/** Redocly's name of a path item's type, and of the type of its operations. */
const PATH_ITEM_TYPE = "PathItem";
const OPERATION_TYPE = "Operation";

/** Shown by the `struct` rule, for a config that turns it on: `Expected type ... but got null`. */
const EMPTY_OPERATION_TYPE = { name: "Operation (empty)", properties: {} };

const operationTypeOf = (value: unknown) =>
  value === null ? EMPTY_OPERATION_TYPE : OPERATION_TYPE;

/**
 * The document types Redocly lints with. An operation without a value (`get:`) gets a type of its
 * own, which no rule for operations visits: YAML's null means that there is no operation, and
 * such a rule reads a field of it and throws a `TypeError` (`operation-operationId-unique`, which
 * the default config turns on).
 */
export function lintTypesOf(document: unknown): LintTypes {
  const types: LintTypes = getTypes(detectSpec(document));
  const pathItem = types[PATH_ITEM_TYPE];
  if (pathItem === undefined) {
    // Redocly gives every OpenAPI version this type; a missing one is a Redocly change to port.
    throw new Error("Redocly has no PathItem type");
  }
  const operations = Object.fromEntries(HTTP_METHODS.map((method) => [method, operationTypeOf]));
  const properties = { ...pathItem.properties, ...operations };
  return { ...types, [PATH_ITEM_TYPE]: { ...pathItem, properties } };
}
