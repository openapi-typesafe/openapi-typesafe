import { describe, expect, it } from "vitest";
import { unsupportedKeysError } from "../../../src/adapters/redocly-loader/unsupported-keys.js";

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
