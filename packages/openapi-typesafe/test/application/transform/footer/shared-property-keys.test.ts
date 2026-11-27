import { describe, expect, it } from "vitest";
import { sharedPropertyKeys } from "../../../../src/application/transform/footer/shared-property-keys.js";
import { MemberIndex } from "../../../../src/application/transform/member-index.js";
import {
  irKeyword,
  irObject,
  irProperty,
  irStringIndexSignature,
} from "../../../../src/domain/ir/constructors.js";
import type { IrObjectType } from "../../../../src/domain/ir/nodes.js";

/** An object of string properties with the names, in order. */
function objectOf(...names: string[]): IrObjectType {
  return irObject(
    names.map((name) => irProperty({ kind: "identifier", text: name }, irKeyword("string"))),
  );
}

describe("sharedPropertyKeys", () => {
  it("sharedPropertyKeys of objects lists keys of two of them in first-member order", () => {
    const objects = [objectOf("a", "b", "c", "d"), objectOf("d", "x", "b"), objectOf("x")];

    expect(sharedPropertyKeys(new MemberIndex(), objects)).toEqual(["b", "d", "x"]);
  });

  it("sharedPropertyKeys of objects keeps a key the largest object repeats", () => {
    const objects = [objectOf("y"), objectOf("a", "r", "c", "r")];

    expect(sharedPropertyKeys(new MemberIndex(), objects)).toEqual(["r"]);
  });

  it("sharedPropertyKeys of objects of equal size finds the key they share", () => {
    const objects = [objectOf("a", "b"), objectOf("b", "c")];

    expect(sharedPropertyKeys(new MemberIndex(), objects)).toEqual(["b"]);
  });

  it("sharedPropertyKeys of objects without shared properties ignores index signatures", () => {
    const signature = irStringIndexSignature("key", irKeyword("string"));
    const objects = [irObject([signature, ...objectOf("a").members]), irObject([signature])];

    expect(sharedPropertyKeys(new MemberIndex(), objects)).toEqual([]);
  });
});
