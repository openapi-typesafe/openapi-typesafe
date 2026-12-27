/**
 * Where the seeded `--enum` base property puts the schema whose `mode` narrows the base
 * (`enum-base-values-cases.ts`): a component of its own, or inline in a record value, a nested
 * record, a pattern property, an array, an operation's body or response, or a component response
 * or request body. Each holder has the TypeScript type that reads the schema back.
 */

export const HOLDERS = [
  "component",
  "record",
  "nested-record",
  "pattern",
  "array",
  "request-body",
  "response",
  "component-response",
  "component-request-body",
] as const;
export type Holder = (typeof HOLDERS)[number];

const json = (schema: unknown) => ({ content: { "application/json": { schema } } });
const object = (keywords: Record<string, unknown>) => ({ type: "object", ...keywords });
const OK = { description: "ok" };

/** The parts of a document a holder adds the schema to. */
export interface Placed {
  readonly schemas: Record<string, unknown>;
  readonly components: Record<string, unknown>;
  readonly paths: Record<string, unknown>;
}

const NOTHING: Placed = { schemas: {}, components: {}, paths: {} };

function schemaHolder(holder: Holder, cat: unknown): Record<string, unknown> | null {
  switch (holder) {
    case "component":
      return { Cat: cat };
    case "record":
      return { Holder: object({ additionalProperties: cat }) };
    case "nested-record":
      return { Holder: object({ properties: { inner: object({ additionalProperties: cat }) } }) };
    case "pattern":
      return { Holder: object({ patternProperties: { "^x": cat } }) };
    case "array":
      return { Holder: { type: "array", items: cat } };
    default:
      return null;
  }
}

/** The document parts that hold `cat` as `holder` does. */
export function placed(holder: Holder, cat: unknown): Placed {
  const schemas = schemaHolder(holder, cat);
  if (schemas !== null) {
    return { ...NOTHING, schemas };
  }
  switch (holder) {
    case "request-body":
      return { ...NOTHING, paths: { "/pets": { post: { requestBody: json(cat), responses: {} } } } };
    case "response":
      return { ...NOTHING, paths: { "/pets": { get: { responses: { 200: { ...OK, ...json(cat) } } } } } };
    case "component-response":
      return { ...NOTHING, components: { responses: { Out: { ...OK, ...json(cat) } } } };
    default:
      return { ...NOTHING, components: { requestBodies: { In: json(cat) } } };
  }
}

/** `NonNullable` at each step, so a callback that adds `| null` to a holder keeps it readable. */
function access(root: string, keys: readonly string[]): string {
  return keys.reduce((type, key) => `NonNullable<${type}>[${key}]`, root);
}

/** The TypeScript type of the held schema. */
export function heldType(holder: Holder): string {
  const schema = (name: string) => access("components", ['"schemas"', `"${name}"`]);
  const content = ['"content"', '"application/json"'];
  switch (holder) {
    case "component":
      return schema("Cat");
    case "record":
    case "pattern":
      return access(schema("Holder"), ["string"]);
    case "nested-record":
      return access(schema("Holder"), ['"inner"', "string"]);
    case "array":
      return access(schema("Holder"), ["number"]);
    case "request-body":
      return access("paths", ['"/pets"', '"post"', '"requestBody"', ...content]);
    case "response":
      return access("paths", ['"/pets"', '"get"', '"responses"', "200", ...content]);
    case "component-response":
      return access("components", ['"responses"', '"Out"', ...content]);
    case "component-request-body":
      return access("components", ['"requestBodies"', '"In"', ...content]);
  }
}
