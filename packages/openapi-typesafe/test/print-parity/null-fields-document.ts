/**
 * A document with every field the generator reads, for the tests that take their values away one
 * by one (`null-fields.test.ts`).
 */

const schemaRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ "application/json": { schema } });
const text = { type: "string" };

const PARAMETERS = [
  { name: "id", in: "path", required: true, schema: { type: "integer" } },
  { $ref: "#/components/parameters/Limit" },
  { name: "part", in: "query", style: "form", explode: true, schema: schemaRef("Part") },
  { name: "map", in: "query", schema: { additionalProperties: text } },
  { name: "json", in: "query", description: "JSON", content: json({ type: "object" }) },
];

const OPERATION = {
  operationId: "getPet",
  summary: "Get",
  description: "Get a pet",
  deprecated: false,
  tags: ["pet"],
  parameters: PARAMETERS,
  requestBody: { required: true, description: "Body", content: json(schemaRef("Pet")) },
  responses: {
    200: {
      description: "OK",
      headers: { "X-Count": { description: "Count", required: true, schema: { type: "integer" } } },
      content: json({ type: "array", items: schemaRef("Union") }),
    },
    404: { $ref: "#/components/responses/NotFound" },
  },
  callbacks: {
    done: { "{$request.body#/url}": { post: { responses: { 200: { description: "OK" } } } } },
  },
};

const SCHEMAS = {
  Base: {
    type: "object",
    title: "Base",
    description: "Every pet",
    required: ["id"],
    properties: {
      id: { ...text, format: "uuid", description: "Id", example: "a", default: "z" },
      age: { type: "integer", nullable: true },
    },
  },
  Pet: { allOf: [schemaRef("Base"), { required: ["id"] }, schemaRef("Part")], required: ["age"] },
  Sibling: { ...schemaRef("Base"), required: ["age"], properties: { more: text } },
  Part: {
    type: "object",
    required: ["list"],
    properties: {
      list: { type: "array", items: { type: "number" }, minItems: 1, maxItems: 2 },
      secret: { ...text, writeOnly: true },
      old: { ...text, deprecated: true, readOnly: true },
    },
  },
  Tuple: { type: "array", prefixItems: [text, { type: "number" }], items: text, minItems: 1 },
  Rest: {
    type: "array",
    prefixItems: [text],
    unevaluatedItems: text,
    contains: { type: "number" },
  },
  Union: {
    type: "object",
    properties: { kind: text },
    required: ["kind"],
    oneOf: [schemaRef("First"), schemaRef("Second")],
    discriminator: { propertyName: "kind", mapping: { first: "#/components/schemas/First" } },
  },
  First: { allOf: [schemaRef("Union"), { type: "object", properties: { one: text } }] },
  Second: { type: "object", properties: { kind: { const: "second" } } },
  AnyRequired: {
    type: "object",
    properties: { a: text, b: text },
    anyOf: [{ required: ["a"] }, { required: ["b"] }],
  },
  OneRequired: { type: "object", properties: { a: text }, oneOf: [{ required: ["a"] }] },
  Values: { type: "object", properties: { a: text }, unevaluatedProperties: { type: "number" } },
  Patterns: { type: "object", patternProperties: { "^a": text } },
  Status: {
    ...text,
    enum: ["on", "off"],
    "x-enum-varnames": ["On", "Off"],
    "x-enum-descriptions": ["Is on", "Is off"],
  },
  Level: { type: ["string", "null"], enum: ["low", null] },
  File: { ...text, contentMediaType: "image/png", contentEncoding: "base64" },
  Definitions: { type: "object", $defs: { Inner: { ...text, readOnly: true } } },
  Pointer: { properties: { secret: { $ref: "#/components/schemas/Part/properties/secret" } } },
};

/** `$ref`s into a list and into `$defs`, whose types the original wrote with keys they lack. */
const DEEP_POINTERS = {
  type: "object",
  properties: {
    item: { $ref: "#/components/schemas/Part/properties/list/items" },
    inner: { $ref: "#/components/schemas/Definitions/$defs/Inner" },
  },
};

/** A document whose types are those of the original. */
export const COMPLETE_DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "Complete", version: "1" },
  paths: {
    "/pets/{id}": {
      parameters: [{ name: "trace", in: "header", schema: text }],
      get: OPERATION,
      post: { requestBody: { $ref: "#/components/requestBodies/New" }, responses: {} },
    },
    "/shared": { $ref: "#/components/pathItems/Shared" },
  },
  webhooks: { changed: { post: { operationId: "changed", responses: {} } } },
  components: {
    schemas: SCHEMAS,
    responses: { NotFound: { description: "None", content: json(text) } },
    parameters: { Limit: { name: "limit", in: "query", schema: { type: "integer", default: 3 } } },
    requestBodies: { New: { content: json(text) } },
    headers: { Trace: { schema: text } },
    pathItems: { Shared: { get: { responses: { 200: { description: "OK" } } } } },
  },
};

/** The same with `$ref`s that the original typed wrong. */
export const DEEP_DOCUMENT = {
  ...COMPLETE_DOCUMENT,
  components: {
    ...COMPLETE_DOCUMENT.components,
    schemas: { ...SCHEMAS, DeepPointers: DEEP_POINTERS },
  },
};

/** The keys from the root to a value. */
export type Place = readonly string[];

/** The place of every value of a document, the root left out. */
export function placesOf(value: unknown, place: Place = []): Place[] {
  const entries = typeof value === "object" && value !== null ? Object.entries(value) : [];
  return entries.flatMap(([key, field]) => [[...place, key], ...placesOf(field, [...place, key])]);
}

/** A copy of the document with no value at the place, as `properties:` has none in YAML. */
export function withNullAt(whole: object, place: Place): object {
  const document = structuredClone(whole);
  let holder = document as Record<string, never>;
  for (const key of place.slice(0, -1)) {
    holder = holder[key] as unknown as Record<string, never>;
  }
  holder[place.at(-1) as string] = null as never;
  return document;
}
