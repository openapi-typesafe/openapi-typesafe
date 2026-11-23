import { describe, expect, it } from "vitest";
import { baseEnumChoiceSettler } from "../../../../src/application/transform/document/base-enum-choices.js";
import { unionOf } from "../../../../src/application/transform/type-combinators.js";
import {
  irIndexedAccess,
  irIntersection,
  irKeyword,
  irObject,
  irProperty,
  irRaw,
  irReadonly,
  irReference,
  irString,
  irStringIndexSignature,
  irUnion,
} from "../../../../src/domain/ir/constructors.js";
import type { IrDeclaration, IrReferenceType, IrType } from "../../../../src/domain/ir/nodes.js";

/**
 * Settling a base's enum members against the final types (`baseEnumChoiceSettler`): the members
 * stay where the other parts at the place print the enum, the values become literals where they
 * print none, both are kept where the read cannot tell, and a `null` the base left out comes back
 * where the final parts admit it.
 */

const SCHEMAS = "#/components/schemas";
const LITERAL_A = irString("a", "json");
const NULL = irKeyword("null");
const MEMBERS: IrReferenceType = { ...irReference("PetMode"), enumValues: ["a"] };
const BOTH = unionOf([MEMBERS, LITERAL_A]);
const LITERALS_RAW = irRaw('"a" | "b"');

/** The reference a base reading leaves at `Cat.mode` (or at `place`), before settlement. */
function choiceAt(place = `${SCHEMAS}/Cat/mode`, isNullDropped = false): IrReferenceType {
  return { ...MEMBERS, baseEnumChoice: { place, literals: LITERAL_A, isNullDropped } };
}

const property = (name: string, type: IrType) =>
  irProperty({ kind: "identifier", text: name }, type, { isOptional: true });
const withMode = (type: IrType) => irObject([property("mode", type)]);
const schemaOf = (name: string) =>
  irIndexedAccess(
    irIndexedAccess(irReference("components"), irString("schemas", "json")),
    irString(name, "json"),
  );
const modeAt = (name: string) => irIndexedAccess(schemaOf(name), irString("mode", "json"));
/** `Cat` as `Pet & { mode?: <mode> }`. */
const petAnd = (mode: IrType) => irIntersection([schemaOf("Pet"), withMode(mode)]);

function enumNamed(name: string): IrDeclaration {
  return { kind: "enum", name, isExported: true, members: [], comments: [] };
}

function declarationsOf(schemas: Record<string, IrType>): IrDeclaration[] {
  const members = Object.entries(schemas).map(([name, type]) => property(name, type));
  const components: IrDeclaration = {
    kind: "interface",
    name: "components",
    isExported: true,
    members: [property("schemas", irObject(members))],
    comments: [],
  };
  return [enumNamed("PetMode"), enumNamed("OtherMode"), components];
}

/** `Cat` once the choice in it is settled against the other schemas. */
function settledCat(others: Record<string, IrType>, cat: IrType): IrType | undefined {
  const declarations = declarationsOf({ ...others, Cat: cat });
  const [, , components] = baseEnumChoiceSettler(declarations)(declarations);
  const schemas = components?.kind === "interface" ? components.members[0]?.type : undefined;
  const members = schemas?.kind === "object" ? schemas.members : [];
  return members.find(
    (member) =>
      member.kind === "property" && member.name.kind === "identifier" && member.name.text === "Cat",
  )?.type;
}

describe("baseEnumChoiceSettler: enum or literals", () => {
  it("baseEnumChoiceSettler keeps the members where the base prints the enum", () => {
    const pet = withMode(irReference("PetMode"));

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler uses the literals where the base prints another enum", () => {
    const pet = withMode(irReference("OtherMode"));

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(LITERAL_A));
  });

  it("baseEnumChoiceSettler keeps both where one part prints the enum and one literals", () => {
    const others = { Pet: withMode(irReference("PetMode")), Raw: withMode(LITERALS_RAW) };
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), schemaOf("Raw"), withMode(mode)]);

    expect(settledCat(others, cat(choiceAt()))).toEqual(cat(BOTH));
  });

  it("baseEnumChoiceSettler reads a choice of the base by how that choice settles", () => {
    const pet = irIntersection([schemaOf("Raw"), withMode(choiceAt(`${SCHEMAS}/Pet/mode`))]);
    const others = { Raw: withMode(LITERALS_RAW), Pet: pet };

    const cat = settledCat(others, petAnd(choiceAt()));

    expect(cat).toEqual(petAnd(LITERAL_A));
  });

  it("baseEnumChoiceSettler reads the type arguments of a generic type", () => {
    const pet = withMode(irReference("Readonly", [irReference("PetMode")]));

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler keeps the members where the enum meets a keyword", () => {
    const pet = withMode(irIntersection([irReference("PetMode"), irKeyword("string")]));

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler reads the enum inside a readonly type", () => {
    const pet = withMode(irReadonly(irReference("PetMode")));

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler steps into a readonly base", () => {
    const pet = irReadonly(withMode(irReference("PetMode")));

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a property through an index signature", () => {
    const pet = irObject([irStringIndexSignature("key", irReference("PetMode"))]);

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler reads only the union member that holds the choice", () => {
    const others = { Pet: withMode(irReference("PetMode")), Raw: withMode(LITERALS_RAW) };
    const rawPart = irIntersection([schemaOf("Raw"), withMode(irKeyword("string"))]);
    const cat = (mode: IrType) => irUnion([petAnd(mode), rawPart]);

    const settled = settledCat(others, cat(choiceAt(`${SCHEMAS}/Cat/oneOf/0/mode`)));

    expect(settled).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler leaves the origin of a raw type unread", () => {
    const origin: Record<string, unknown> = {};
    origin.parent = origin;
    // The raw part sits in Cat itself, so the read looks for the choice inside it.
    const raw = withMode(irRaw('"a" | "b"', origin));
    const cat = (mode: IrType) => irIntersection([raw, withMode(mode)]);

    expect(settledCat({}, cat(choiceAt()))).toEqual(cat(LITERAL_A));
  });

  it("baseEnumChoiceSettler finds no other part below an enum", () => {
    const pet = withMode(irReference("PetMode"));
    const cat = (mode: IrType) => irIntersection([schemaOf("Pet"), withMode(withMode(mode))]);

    expect(settledCat({ Pet: pet }, cat(choiceAt(`${SCHEMAS}/Cat/mode/mode`)))).toEqual(
      cat(LITERAL_A),
    );
  });

  it("baseEnumChoiceSettler reads a place that refers back to the choice's own place", () => {
    const pet = withMode(modeAt("Cat"));

    expect(settledCat({ Pet: pet }, petAnd(choiceAt()))).toEqual(petAnd(MEMBERS));
  });
});

describe("baseEnumChoiceSettler: null the base left out", () => {
  const dropped = choiceAt(`${SCHEMAS}/Cat/mode`, true);

  it("baseEnumChoiceSettler adds null back where the base's text writes null", () => {
    const pet = withMode(irRaw('"a" | null'));

    expect(settledCat({ Pet: pet }, petAnd(dropped))).toEqual(petAnd(unionOf([LITERAL_A, NULL])));
  });

  it("baseEnumChoiceSettler adds null back where the base is a generic type", () => {
    const pet = withMode(irReference("Readonly", [irReference("PetMode")]));

    expect(settledCat({ Pet: pet }, petAnd(dropped))).toEqual(petAnd(unionOf([MEMBERS, NULL])));
  });

  it("baseEnumChoiceSettler leaves null out where the base is the enum", () => {
    const pet = withMode(irReference("PetMode"));

    expect(settledCat({ Pet: pet }, petAnd(dropped))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler leaves null out where the base reads a place without null", () => {
    const others = { Raw: withMode(irReference("PetMode")), Pet: withMode(modeAt("Raw")) };

    expect(settledCat(others, petAnd(dropped))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler adds null back where a choice of the base adds its null back", () => {
    const pet = irIntersection([schemaOf("Raw"), withMode(choiceAt(`${SCHEMAS}/Pet/mode`, true))]);
    const others = { Raw: withMode(irUnion([irReference("PetMode"), NULL])), Pet: pet };

    expect(settledCat(others, petAnd(dropped))).toEqual(petAnd(unionOf([MEMBERS, NULL])));
  });
});
