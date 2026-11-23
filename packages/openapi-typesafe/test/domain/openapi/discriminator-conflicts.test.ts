import { describe, expect, it } from "vitest";
import { findDiscriminatorValueConflicts } from "../../../src/domain/openapi/discriminator-conflicts.js";

const KIND_OTHER = { type: "object", properties: { kind: { type: "string", enum: ["other"] } } };

function documentWith(owner: Record<string, unknown>, members: readonly string[]) {
  const schemas = Object.fromEntries(members.map((name) => [name, KIND_OTHER]));
  return { components: { schemas: { Owner: owner, ...schemas } } };
}

describe("findDiscriminatorValueConflicts", () => {
  it("findDiscriminatorValueConflicts with two keys of one member lists both in mapping order", () => {
    const owner = {
      discriminator: {
        propertyName: "kind",
        mapping: { second: "#/components/schemas/Cat", first: "#/components/schemas/Cat" },
      },
      oneOf: [{ $ref: "#/components/schemas/Cat" }],
    };

    const [conflict] = findDiscriminatorValueConflicts(documentWith(owner, ["Cat"]));

    expect(conflict?.values).toEqual(["second", "first"]);
    expect(conflict?.isImplicit).toBe(false);
  });

  it("findDiscriminatorValueConflicts matches a mapping name and an escaped $ref of one member", () => {
    const owner = {
      discriminator: { propertyName: "kind", mapping: { hash: "a#b" } },
      oneOf: [{ $ref: "#/components/schemas/a%23b" }],
    };

    const conflicts = findDiscriminatorValueConflicts(documentWith(owner, ["a#b"]));

    expect(conflicts.map(({ member, values }) => [member, values])).toEqual([
      ["#/components/schemas/a%23b", ["hash"]],
    ]);
  });

  it("findDiscriminatorValueConflicts gives an unmapped member its schema name", () => {
    const owner = {
      discriminator: { propertyName: "kind", mapping: { dog: "#/components/schemas/Dog" } },
      oneOf: [{ $ref: "#/components/schemas/Cat" }],
    };

    const conflicts = findDiscriminatorValueConflicts(documentWith(owner, ["Cat", "Dog"]));

    expect(conflicts.map(({ member, values, isImplicit }) => [member, values, isImplicit])).toEqual(
      [
        ["#/components/schemas/Cat", ["Cat"], true],
        ["#/components/schemas/Dog", ["dog"], false],
      ],
    );
  });
});
