import { describe, expect, it } from "vitest";
import { MemberIndex } from "../../../src/application/transform/member-index.js";
import {
  irKeyword,
  irProperty,
  irStringIndexSignature,
} from "../../../src/domain/ir/constructors.js";
import type { IrMember } from "../../../src/domain/ir/nodes.js";

const first = irProperty({ kind: "identifier", text: "id" }, irKeyword("string"));
const second = irProperty({ kind: "string", value: "id" }, irKeyword("number"));
const numbered = irProperty({ kind: "number", text: "200" }, irKeyword("boolean"));
const stringSignature = irStringIndexSignature("key", irKeyword("unknown"));
const otherSignature = irStringIndexSignature("name", irKeyword("never"));

describe("MemberIndex", () => {
  it("MemberIndex.property with two properties of one key finds the first, as find does", () => {
    const members: IrMember[] = [stringSignature, first, second];

    expect(new MemberIndex().property(members, "id")).toBe(first);
  });

  it("MemberIndex.property reads a number name by its text and misses an unknown key", () => {
    const index = new MemberIndex();
    const members: IrMember[] = [numbered, stringSignature];

    expect(index.property(members, "200")).toBe(numbered);
    expect(index.property(members, "key")).toBeUndefined();
  });

  it("MemberIndex.propertiesNamed lists every property of a key, as filter does", () => {
    const index = new MemberIndex();
    const members: IrMember[] = [first, stringSignature, numbered, second];

    expect(index.propertiesNamed(members, "id")).toEqual([first, second]);
    expect(index.propertiesNamed(members, "key")).toEqual([]);
  });

  it("MemberIndex.propertyKeys gives each key the position of its first property", () => {
    const members: IrMember[] = [stringSignature, first, numbered, second];

    const keys = new MemberIndex().propertyKeys(members);

    expect([...keys].map(([key, { position }]) => [key, position])).toEqual([
      ["id", 1],
      ["200", 2],
    ]);
  });

  it("MemberIndex.repeatedKeys lists the keys of two or more properties", () => {
    const members: IrMember[] = [numbered, first, second];

    expect(new MemberIndex().repeatedKeys(members)).toEqual(["id"]);
    expect(new MemberIndex().repeatedKeys([numbered, first])).toEqual([]);
  });

  it("MemberIndex.indexSignatures lists the signatures in member order", () => {
    const members: IrMember[] = [otherSignature, first, stringSignature];

    expect(new MemberIndex().indexSignatures(members)).toEqual([otherSignature, stringSignature]);
  });

  it("MemberIndex keeps the members of two object types apart", () => {
    const index = new MemberIndex();

    expect(index.property([first], "id")).toBe(first);
    expect(index.property([second], "id")).toBe(second);
    expect(index.indexSignatures([stringSignature])).toEqual([stringSignature]);
    expect(index.indexSignatures([otherSignature])).toEqual([otherSignature]);
  });
});
