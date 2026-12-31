import { createConfig } from "@redocly/openapi-core";
import { describe, expect, it } from "vitest";
import openapiTS, { astToString } from "../../src/index.js";

/**
 * A plugin of the user's Redocly config, as Redocly takes one: types, rules, preprocessors and
 * decorators. The loader walks documents with node types of its own (`node-types.ts`), and
 * everything a plugin does with the types must work as it does in Redocly.
 */

type Types = Record<string, Record<string, unknown> & { properties: Record<string, unknown> }>;
type Node = Record<string, unknown>;
interface Context {
  readonly key: string | number;
  readonly type: { readonly name: string; readonly properties: object };
}
type Visitor = (node: Node, context: Context) => void;

interface PluginParts {
  readonly types?: (types: Types) => Record<string, unknown>;
  readonly rule?: Record<string, Visitor>;
  readonly preprocessor?: Record<string, Visitor>;
  readonly decorator?: Record<string, Visitor>;
  readonly struct?: "error";
}

function configOf({ types, rule, preprocessor, decorator, struct }: PluginParts) {
  const visitors = (visitor: Record<string, Visitor> = {}) => ({ oas3: { own: () => visitor } });
  const plugin = {
    id: "p",
    typeExtension: { oas3: (all: Types) => types?.(all) ?? all },
    rules: visitors(rule),
    preprocessors: visitors(preprocessor),
    decorators: visitors(decorator),
  };
  const config = {
    plugins: [plugin],
    rules: { "p/own": "error", ...(struct && { struct }) },
    preprocessors: { "p/own": "on" },
    decorators: { "p/own": "on" },
  };
  return createConfig(config as never);
}

const RESPONSES = { 200: { description: "OK" } };

function documentOf(extension: Node = {}, pathItem: Node = {}) {
  const get = { operationId: "getA", description: "Read", responses: RESPONSES, ...extension };
  const post = { operationId: "postA", description: "Write", responses: RESPONSES };
  const schemas = { B: { type: "object", properties: { b: { type: "string" } } } };
  return {
    openapi: "3.1.0",
    info: { title: "t", version: "1" },
    paths: { "/a": { get, post, ...pathItem } },
    components: { schemas },
  };
}

async function generate(document: object, parts: PluginParts): Promise<string> {
  const redocly = await configOf(parts);
  return astToString(await openapiTS(document as never, { redocly, silent: true }));
}

/** A node type written where it is used, whose keys all have one type, and a value of it. */
const OWN_MAP = { name: "OwnMap", properties: {}, additionalProperties: "Schema" };
const MAP = { constructor: { type: "integer" }, plain: { type: "integer" } };

/** The types with some more, and with properties added to Redocly's own types. */
function withTypes(added: Node, properties: Readonly<Record<string, Node>> = {}) {
  return (types: Types) => {
    const changed = Object.entries(properties).map(([name, more]) => {
      const type = types[name] as Types[string];
      return [name, { ...type, properties: { ...type.properties, ...more } }];
    });
    return { ...types, ...added, ...Object.fromEntries(changed) };
  };
}

/** A visitor that writes down the key of each node it is given. */
function recorder() {
  const keys: (string | number)[] = [];
  const visit: Visitor = (_node, { key }) => {
    keys.push(key);
  };
  return { keys, visit };
}

describe("the types of a Redocly plugin", () => {
  it("openapiTS with an unused type that has no properties gives types", async () => {
    const types = withTypes({ TagNames: { items: { type: "string" } } });

    expect(await generate(documentOf(), { types })).toContain("getA: {");
  });

  it("openapiTS with a type that lists keys named like object methods gives them its types", async () => {
    const { keys, visit } = recorder();
    const listed = Object.fromEntries(
      Object.getOwnPropertyNames(Object.prototype)
        .filter((name) => name !== "__proto__")
        .map((name) => [name, "Schema"]),
    );
    const types = withTypes({}, { Schema: listed });
    const schema = Object.fromEntries(Object.keys(listed).map((name) => [name, { type: "string" }]));

    await generate(documentOf({ parameters: [{ name: "a", in: "query", schema }] }), {
      types,
      rule: { Schema: visit },
    });

    expect(keys).toEqual(expect.arrayContaining(Object.keys(listed)));
  });

  it("openapiTS with a type of a list visits the list and its items", async () => {
    const { keys, visit } = recorder();
    const types = withTypes({ SchemaRow: { items: "Schema" } }, { Operation: { "x-row": "SchemaRow" } });
    const document = documentOf({ "x-row": [{ type: "integer" }, { type: "string" }] });

    await generate(document, { types, rule: { SchemaRow: visit, Schema: visit } });

    expect(keys).toEqual(expect.arrayContaining(["x-row", 0, 1]));
  });

  it("openapiTS reads every key of a target that directResolveAs gives a type", async () => {
    const { keys, visit } = recorder();
    const direct = { type: "string", directResolveAs: OWN_MAP };
    const types = withTypes({}, { Operation: { "x-target": direct } });
    const document = { ...documentOf({ "x-target": "#/x-map" }), "x-map": MAP };

    await generate(document, { types, rule: { Schema: visit } });

    expect(keys).toEqual(expect.arrayContaining(["plain", "constructor"]));
  });

  it("openapiTS with an own type for an operation visits it by that type", async () => {
    const [own, other] = [recorder(), recorder()];
    const types = (all: Types) => withTypes({ GetOp: { ...all.Operation } }, { PathItem: { get: "GetOp" } })(all);
    const rule = { GetOp: own.visit, Operation: other.visit };

    await generate(documentOf(), { types, rule });
    await generate(documentOf({}, { put: null }), { types, rule });

    expect([...new Set(own.keys)]).toEqual(["get"]);
    expect([...new Set(other.keys)]).toEqual(["post"]);
  });

  it("openapiTS with an own type for an operation runs its preprocessor and decorator", async () => {
    const types = (all: Types) => withTypes({ GetOp: { ...all.Operation } }, { PathItem: { get: "GetOp" } })(all);
    const preprocessor = {
      GetOp: (operation: Node) => {
        operation.summary = "Prepared";
      },
    };
    const decorator = {
      GetOp: (operation: Node) => {
        operation.description = `Decorated after ${operation.summary}`;
      },
    };

    const output = await generate(documentOf({}, { put: null }), { types, preprocessor, decorator });

    expect(output.match(/@description Decorated after Prepared/g)?.length).toBeGreaterThan(0);
    expect(output).toContain("@description Write");
  });

  it.each([
    ["additionalProperties of a listed type", { properties: {}, additionalProperties: OWN_MAP }, { a: MAP }],
    ["a function in it", { properties: {}, additionalProperties: () => OWN_MAP }, { a: MAP }],
    ["items of a listed type", { properties: {}, items: OWN_MAP }, [MAP]],
    ["a function in items", { properties: {}, items: () => OWN_MAP }, [MAP]],
    ["a property", { properties: { a: OWN_MAP } }, { a: MAP }],
    ["a property's function", { properties: { a: () => OWN_MAP } }, { a: MAP }],
  ])("openapiTS reads every key by a type given in %s", async (_, holder, value) => {
    const { keys, visit } = recorder();
    const types = withTypes({ Holder: holder }, { Operation: { "x-own": "Holder" } });

    await generate(documentOf({ "x-own": value }), { types, rule: { Schema: visit } });

    expect(keys).toEqual(expect.arrayContaining(["plain", "constructor"]));
  });

  it("openapiTS with extensionsPrefix visits the extensions of an own type", async () => {
    const { keys, visit } = recorder();
    const types = withTypes(
      { Owner: { properties: { name: { type: "string" } }, extensionsPrefix: "y-" } },
      { Operation: { "x-owner": "Owner" } },
    );
    const document = documentOf({ "x-owner": { name: "me", "y-more": { a: 1 } } });

    await generate(document, { types, rule: { SpecExtension: visit } });

    expect(keys).toContain("y-more");
  });

  it.each([
    ["a list", ["name"]],
    ["a function", () => ["name"]],
  ])("openapiTS with the struct rule checks required fields given as %s", async (_, required) => {
    const types = withTypes(
      { Owner: { properties: { name: { type: "string" } }, required } },
      { Operation: { "x-owner": "Owner" } },
    );
    const run = (owner: Node) => generate(documentOf({ "x-owner": owner }), { types, struct: "error" });

    await expect(run({ name: "me" })).resolves.toContain("getA: {");
    await expect(run({})).rejects.toThrow("The field `name` must be present on this level.");
  });

  it("openapiTS follows the text of a property with directResolveAs", async () => {
    const { keys, visit } = recorder();
    const target = { name: "Target", properties: {} };
    const direct = { type: "string", directResolveAs: target };
    const types = withTypes({ Target: target }, { Operation: { "x-target": direct } });
    const document = documentOf({ "x-target": "#/components/schemas/B" });

    await generate(document, { types, rule: { Target: visit } });

    expect(keys).toContain("x-target");
  });

  it("openapiTS gives a rule types whose properties have the methods of an object", async () => {
    const found = new Set<string>();
    const any: Visitor = (_node, { type }) => {
      // The call a rule may make, not `Object.hasOwn`.
      const { properties } = type as { properties: { hasOwnProperty(key: string): boolean } };
      if (Object.hasOwn(properties, "operationId")) {
        found.add(type.name);
      }
    };

    await generate(documentOf(), { rule: { any } });

    expect([...found]).toContain("Operation");
    expect([...found]).not.toContain("PathItem");
  });

  it("openapiTS with the struct rule names an empty operation as Redocly does", async () => {
    const run = generate(documentOf({}, { put: null }), { struct: "error" });

    await expect(run).rejects.toThrow("Expected type `Operation` (object) but got `null`");
  });

  it("openapiTS names a key that only the walk of Redocly's bundle fails on", async () => {
    const example = JSON.parse('{"constructor": {"name": "constructor", "properties": {}}}');

    await expect(generate(documentOf({ "x-a": example }), {})).rejects.toMatchObject({
      code: "SCHEMA_KEY_UNSUPPORTED",
      details: { keys: [{ key: "constructor", pointer: "#/paths/~1a/get/x-a/constructor" }] },
    });
  });

  it("openapiTS gives an error of a rule to the caller unchanged", async () => {
    const failure = new TypeError("mine");
    const rule = {
      Operation: () => {
        throw failure;
      },
    };
    const example = JSON.parse('{"constructor": {"name": "Ferrari", "properties": {}}}');

    await expect(generate(documentOf({ "x-a": example }), { rule })).rejects.toBe(failure);
  });
});
