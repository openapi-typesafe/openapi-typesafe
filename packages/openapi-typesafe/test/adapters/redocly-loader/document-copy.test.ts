import vm from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { copyOfDocument } from "../../../src/adapters/redocly-loader/document-copy.js";

/** Deep enough to overflow a copy that calls itself per level. */
const DEEP = 100_000;

/** Every object of a document, by identity. */
function nodesOf(document: unknown): Set<unknown> {
  const nodes = new Set<unknown>();
  JSON.stringify(document, (_key, value) => {
    if (typeof value === "object" && value !== null) {
      nodes.add(value);
    }
    return value;
  });
  return nodes;
}

describe("copyOfDocument", () => {
  it("copyOfDocument gives an equal document that shares no node with the original", () => {
    fc.assert(
      fc.property(fc.object({ withNullPrototype: true, withSparseArray: true }), (document) => {
        const copy = copyOfDocument(document);

        expect(copy).toStrictEqual(document);
        expect([...nodesOf(copy)].filter((node) => nodesOf(document).has(node))).toEqual([]);
      }),
    );
  });

  it("copyOfDocument keeps shared nodes shared and cycles closed", () => {
    const shared = { type: "string" };
    const document: Record<string, unknown> = { a: shared, b: [shared] };
    document.self = document;

    const copy = copyOfDocument(document) as { a: object; b: object[]; self: object };

    expect(copy.a).not.toBe(shared);
    expect(copy.b[0]).toBe(copy.a);
    expect(copy.self).toBe(copy);
  });

  it("copyOfDocument keeps undefined values and the order of the keys", () => {
    const copy = copyOfDocument({ b: undefined, a: 1 });

    expect(Object.entries(copy)).toEqual([
      ["b", undefined],
      ["a", 1],
    ]);
  });

  it("copyOfDocument keeps values that are no part of a document as they are", () => {
    const values = [
      new Date(0),
      () => 1,
      new Map(),
      /a/,
      new URL("https://a.example"),
      Buffer.from("a"),
    ];

    const copy = copyOfDocument({ "x-values": values });

    copy["x-values"].forEach((value, index) => {
      expect(value).toBe(values[index]);
    });
  });

  it("copyOfDocument copies prototype keys as keys", () => {
    const document = JSON.parse('{"__proto__": {"polluted": {}}, "constructor": {"a": {}}}');

    const copy = copyOfDocument(document);

    expect(Object.keys(copy)).toEqual(["__proto__", "constructor"]);
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(copy, "__proto__")?.value).toEqual({ polluted: {} });
    expect(Object.getOwnPropertyDescriptor(copy, "__proto__")?.value).not.toBe(
      Object.getOwnPropertyDescriptor(document, "__proto__")?.value,
    );
  });

  it("copyOfDocument copies objects of a class and of another realm", () => {
    class Model {
      type = "object";
      get kind() {
        return `a ${this.type}`;
      }
    }
    const document = { model: new Model(), foreign: vm.runInNewContext("({ a: {} })") };

    const copy = copyOfDocument(document);

    expect(copy.model).toBeInstanceOf(Model);
    expect(copy.model.kind).toBe("a object");
    expect(copy.model).not.toBe(document.model);
    expect(copy.foreign.a).not.toBe(document.foreign.a);
  });

  it("copyOfDocument copies a very deep document without a stack overflow", () => {
    let document: Record<string, unknown> = {};
    for (let level = 0; level < DEEP; level++) {
      document = { a: document };
    }

    let depth = 0;
    let node = copyOfDocument(document);
    while (node.a !== undefined) {
      node = node.a as Record<string, unknown>;
      depth += 1;
    }

    expect(depth).toBe(DEEP);
  });
});
