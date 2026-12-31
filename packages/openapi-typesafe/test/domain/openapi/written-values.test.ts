import { describe, expect, it } from "vitest";
import { refuseRepeatedValues } from "../../../src/domain/openapi/written-values.js";

/** Enough places of the shared list for more than 1,000,000 nodes and 100 times what is stored. */
const PLACES = 150;
const ROWS = 9_000;

/** Holders that each have the same list, at a place that `at` gives it. */
function documentSharing(at: (list: readonly object[]) => object): object {
  const list = Array.from({ length: ROWS }, () => ({ a: 1 }));
  return { holders: Array.from({ length: PLACES }, () => at(list)) };
}

describe("refuseRepeatedValues", () => {
  it.each(["const", "default", "description", "enum", "example", "examples"])(
    "refuseRepeatedValues of a list that %s shares over the limit fails with SCHEMA_TOO_DEEP",
    (key) => {
      const document = documentSharing((list) => ({ [key]: list }));

      expect(() => refuseRepeatedValues(document)).toThrow(
        expect.objectContaining({ code: "SCHEMA_TOO_DEEP" }),
      );
    },
  );

  it.each<[string, (list: readonly object[]) => object]>([
    ["a map of examples", (list) => ({ examples: { a: { value: list } } })],
    ["an extension", (list) => ({ "x-a": list })],
  ])("refuseRepeatedValues of a list that %s shares passes, as no type shows it", (_name, at) => {
    expect(() => refuseRepeatedValues(documentSharing(at))).not.toThrow();
  });
});
