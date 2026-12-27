import { describe, expect, it } from "vitest";
import { JsonValueSet } from "../../../../src/application/transform/schema/json-value-set.js";

/** Two values are equal where their JSON texts are, as the bases compared them before. */
describe("JsonValueSet", () => {
  it("has a string, boolean or number it holds, not one of another type", () => {
    const set = new JsonValueSet(["a", true, 1]);

    expect([set.has("a"), set.has(true), set.has(1)]).toEqual([true, true, true]);
    expect([set.has("1"), set.has("true"), set.has(2)]).toEqual([false, false, false]);
  });

  it("has an object or array equal to one it holds by JSON text", () => {
    const set = new JsonValueSet([{ a: [1] }, [2, "b"]]);

    expect([set.has({ a: [1] }), set.has([2, "b"]), set.has({ a: [2] })]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("has null for a number JSON writes as null, as their texts are equal", () => {
    const set = new JsonValueSet([Number.NaN]);

    expect([set.has(null), set.has(Number.POSITIVE_INFINITY), set.has(0)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("has no object for a string that is its JSON text", () => {
    const set = new JsonValueSet(['{"a":1}']);

    expect(set.has({ a: 1 })).toBe(false);
  });
});
