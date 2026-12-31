import { describe, expect, it } from "vitest";
import { derivedFrom, originOf } from "../../../src/domain/openapi/derived-object.js";
import { EXPECTED, invalidValueAt } from "../../../src/domain/openapi/document-reads.js";
import {
  InvalidPropertyError,
  type InvalidValueError,
} from "../../../src/domain/openapi/invalid-value-error.js";
import { pointerOfObject, withPlacesNamed } from "../../../src/domain/openapi/named-places.js";

/** Deep enough to overflow a search that calls itself per level. */
const DEEP = 100_000;

/** The error a step throws for the value `holder` has at `key`, once `document` names its place. */
function failure(document: unknown, holder: object, key: string | number): InvalidValueError {
  try {
    withPlacesNamed(document, () => {
      throw invalidValueAt(holder, key, EXPECTED.LIST);
    });
  } catch (error) {
    return error as InvalidValueError;
  }
  throw new Error("The step should have failed");
}

describe("pointerOfObject", () => {
  it("pointerOfObject finds an object by identity, not by its content", () => {
    const wanted = {};

    expect(pointerOfObject({ a: {}, "b/c": [{}, wanted] }, wanted)).toBe("#/b~1c/1");
  });

  it("pointerOfObject ends for a document that contains itself", () => {
    const document: Record<string, unknown> = {};
    document.self = { document };

    expect(pointerOfObject(document, {})).toBeUndefined();
  });

  it("pointerOfObject searches a very deep document without a stack overflow", () => {
    const wanted = {};
    let document: object = wanted;
    for (let level = 0; level < DEEP; level++) {
      document = { a: document };
    }

    expect(pointerOfObject(document, wanted)).toHaveLength("#".length + "/a".length * DEEP);
  });
});

describe("withPlacesNamed", () => {
  it("withPlacesNamed gives an error the place of its value", () => {
    const holder = { allOf: 3 };

    const error = failure({ schemas: { A: holder } }, holder, "allOf");

    expect(error.message).toBe("Expected a list, received number at #/schemas/A/allOf");
    expect(error.details).toEqual({ path: "#/schemas/A/allOf", received: "number" });
  });

  it("withPlacesNamed names the place of the original for a value of a copy", () => {
    const original = { allOf: 3 };
    const copy = derivedFrom(derivedFrom(original, {}), { ...original });

    expect(failure({ a: original }, copy, "allOf").message).toContain(" at #/a/allOf");
    expect(originOf(copy)).toBe(original);
    expect(copy).toEqual({ allOf: 3 });
    expect(Object.keys(copy)).toEqual(["allOf"]);
  });

  it.each([
    [{ a: 3 }, "a", 'Expected a list, received number in "a"'],
    [[true], 0, "Expected a list, received boolean as item 0 of a list"],
  ])(
    "withPlacesNamed names only the key in %j, which is not in the document",
    (holder, key, message) => {
      expect(failure({}, holder, key).message).toBe(message);
    },
  );

  it("withPlacesNamed names the schema of an invalid property", () => {
    const schema = {};
    const run = () => {
      throw new InvalidPropertyError("#/x", { key: "p", value: 3 }, schema);
    };

    expect(() => withPlacesNamed({ s: schema }, run)).toThrow(
      "#/s: invalid property p. Expected Schema Object or boolean, got number",
    );
  });

  it("withPlacesNamed passes any other error on unchanged", () => {
    const bug = new TypeError("a bug");
    const run = () => {
      throw bug;
    };

    expect(() => withPlacesNamed({}, run)).toThrow(bug);
  });
});
