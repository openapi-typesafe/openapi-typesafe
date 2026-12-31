import { describe, expect, it } from "vitest";
import {
  isUnsupportedKey,
  unsupportedKeysError,
} from "../../../src/adapters/redocly-loader/unsupported-keys.js";

describe("isUnsupportedKey", () => {
  const withoutPrototype = Object.create(null);

  it.each([
    [{}, "valueOf", 1, true],
    [{}, "toString", 1, false],
    [{}, "constructor", { name: "x" }, true],
    [{}, "constructor", { name: 3 }, false],
    [{}, "name", { name: "x" }, false],
    [{ valueOf: "Schema" }, "valueOf", 1, false],
    [withoutPrototype, "valueOf", 1, false],
    [withoutPrototype, "constructor", { name: "x" }, false],
  ])(
    "isUnsupportedKey with the properties %j and the key %s of %j is %s",
    (properties, key, value, expected) => {
      expect(isUnsupportedKey(properties, key, value)).toBe(expected);
    },
  );
});

describe("unsupportedKeysError", () => {
  it("unsupportedKeysError lists the first keys in the message and all of them in details", () => {
    const keys = Array.from({ length: 7 }, (_, index) => ({
      key: "valueOf",
      pointer: `#/k${index}/valueOf`,
      source: "/x",
    }));
    const error = unsupportedKeysError(keys);

    expect(error.code).toBe("SCHEMA_KEY_UNSUPPORTED");
    expect(error.message).toContain('"valueOf" at #/k4/valueOf in /x and 2 more.');
    expect(error.message).not.toContain("#/k5/");
    expect(error.details).toEqual({ keys });
  });
});
