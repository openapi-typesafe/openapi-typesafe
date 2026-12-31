import { describe, expect, it } from "vitest";
import { walkDocumentObjects } from "../../../src/domain/openapi/document-walk.js";

/** The paths `walkDocumentObjects` reads, noting the objects that have the key `noted`. */
function readPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentObjects(document, (value, path) => {
    paths.push(path().join("/"));
    return "noted" in value;
  });
  return paths;
}

describe("walkDocumentObjects", () => {
  it("walkDocumentObjects reads every object of a tree in document order", () => {
    const document = { a: { b: 1 }, list: [{ c: {} }, "text", null] };

    expect(readPaths(document)).toEqual(["", "a", "list/0", "list/0/c"]);
  });

  it("walkDocumentObjects reads a shared object without a noted one once", () => {
    const shared = { list: [{}] };

    expect(readPaths({ a: shared, b: shared })).toEqual(["", "a", "a/list/0"]);
  });

  it("walkDocumentObjects reads what holds a noted object at each of its places", () => {
    const shared = { plain: {}, inner: [{ noted: true }] };

    expect(readPaths({ a: shared, b: shared })).toEqual([
      "",
      "a",
      "a/plain",
      "a/inner/0",
      "b",
      "b/inner/0",
    ]);
  });

  it.each([false, true])(
    "walkDocumentObjects that notes objects (%s) tells whether one is at two places",
    (isNoted) => {
      const isShared = (document: object) => walkDocumentObjects(document, () => isNoted);
      const shared = {};

      expect(isShared({ a: shared, b: [shared] })).toBe(true);
      expect(isShared({ a: {}, b: [{}] })).toBe(false);
    },
  );

  it("walkDocumentObjects of an object that holds itself runs out of call stack", () => {
    const self: Record<string, unknown> = {};
    self.next = self;

    expect(() => readPaths(self)).toThrow(RangeError);
  });

  it.each(["text", null, undefined])("walkDocumentObjects of %s reads nothing", (document) => {
    expect(readPaths(document)).toEqual([]);
  });
});
