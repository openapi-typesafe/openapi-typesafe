import { describe, expect, it } from "vitest";
import { baseEnumChoiceSettler } from "../../../../src/application/transform/document/base-enum-choices.js";
import { BaseEnumChoices } from "../../../../src/application/transform/schema/base-enum-choices.js";
import { unionOf } from "../../../../src/application/transform/type-combinators.js";
import {
  irArray,
  irIndexedAccess,
  irIntersection,
  irKeyword,
  irObject,
  irProperty,
  irRaw,
  irReadonly,
  irRecord,
  irReference,
  irString,
  irStringIndexSignature,
  irTuple,
  irTupleElement,
  irUnion,
} from "../../../../src/domain/ir/constructors.js";
import type { IrDeclaration, IrReferenceType, IrType } from "../../../../src/domain/ir/nodes.js";

/**
 * Settling a base's enum members against the final types (`baseEnumChoiceSettler`): each choice
 * is read where it is printed, against what each intersection above it holds at the same steps.
 * The members stay where those parts print the enum, the values become literals where they print
 * none, and both are kept where the read cannot tell or finds nothing at all.
 */

const LITERAL_A = irString("a", "json");
const MEMBERS: IrReferenceType = { ...irReference("PetMode"), enumValues: ["a"] };
const BOTH = unionOf([MEMBERS, LITERAL_A]);
const LITERALS_RAW = irRaw('"a" | "b"');
const STRING = irKeyword("string");

/** The choices the base readings noted; each test notes fresh nodes of its own. */
const CHOICES = new BaseEnumChoices();

/** A fresh reference a base reading leaves where it types the values, before settlement. */
function choice(): IrReferenceType {
  return CHOICES.record({ ...MEMBERS }, LITERAL_A);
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

/** `Cat` once the choices in it are settled against the other schemas. */
function settledCat(others: Record<string, IrType>, cat: IrType): IrType | undefined {
  const declarations = declarationsOf({ ...others, Cat: cat });
  const [, , components] = baseEnumChoiceSettler(declarations, CHOICES)(declarations);
  const schemas = components?.kind === "interface" ? components.members[0]?.type : undefined;
  const members = schemas?.kind === "object" ? schemas.members : [];
  const isCat = (name: unknown) => (name as { text?: string }).text === "Cat";
  return members.find((member) => member.kind === "property" && isCat(member.name))?.type;
}

/** The settled `Cat.mode` for a `Pet.mode` of `type`. */
const settledNextTo = (type: IrType) => settledCat({ Pet: withMode(type) }, petAnd(choice()));

describe("baseEnumChoiceSettler: enum or literals", () => {
  it("baseEnumChoiceSettler keeps the members where the base prints the enum", () => {
    expect(settledNextTo(irReference("PetMode"))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler uses the literals where the base prints another enum", () => {
    expect(settledNextTo(irReference("OtherMode"))).toEqual(petAnd(LITERAL_A));
  });

  it("baseEnumChoiceSettler uses the literals where the base's text names no type", () => {
    expect(settledNextTo(LITERALS_RAW)).toEqual(petAnd(LITERAL_A));
  });

  it("baseEnumChoiceSettler keeps both where the base's text names another type", () => {
    expect(settledNextTo(irRaw("Other"))).toEqual(petAnd(BOTH));
  });

  it("baseEnumChoiceSettler keeps both where one part prints the enum and one literals", () => {
    const others = { Pet: withMode(irReference("PetMode")), Raw: withMode(LITERALS_RAW) };
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), schemaOf("Raw"), withMode(mode)]);

    expect(settledCat(others, cat(choice()))).toEqual(cat(BOTH));
  });

  it("baseEnumChoiceSettler reads a choice of the base by how that choice settles", () => {
    const pet = irIntersection([schemaOf("Raw"), withMode(choice())]);
    const others = { Raw: withMode(LITERALS_RAW), Pet: pet };

    expect(settledCat(others, petAnd(choice()))).toEqual(petAnd(LITERAL_A));
  });

  it("baseEnumChoiceSettler reads the type arguments of a generic type", () => {
    expect(settledNextTo(irReference("Readonly", [irReference("PetMode")]))).toEqual(
      petAnd(MEMBERS),
    );
  });

  it("baseEnumChoiceSettler keeps the members where the enum meets a keyword", () => {
    expect(settledNextTo(irIntersection([irReference("PetMode"), STRING]))).toEqual(
      petAnd(MEMBERS),
    );
  });

  it("baseEnumChoiceSettler reads the enum inside a readonly type", () => {
    expect(settledNextTo(irReadonly(irReference("PetMode")))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler steps into a readonly base", () => {
    const pet = irReadonly(withMode(irReference("PetMode")));

    expect(settledCat({ Pet: pet }, petAnd(choice()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a named property through an index signature", () => {
    const pet = irObject([irStringIndexSignature("key", irReference("PetMode"))]);

    expect(settledCat({ Pet: pet }, petAnd(choice()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a place that names another place", () => {
    const others = { Raw: withMode(irReference("PetMode")), Pet: withMode(modeAt("Raw")) };

    expect(settledCat(others, petAnd(choice()))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a place that refers back to the choice's own place", () => {
    expect(settledNextTo(modeAt("Cat"))).toEqual(petAnd(MEMBERS));
  });

  it("baseEnumChoiceSettler leaves the origin of a raw type unread", () => {
    const origin: Record<string, unknown> = {};
    origin.parent = origin;
    const cat = (mode: IrType) =>
      irIntersection([withMode(irRaw('"a" | "b"', origin)), withMode(mode)]);

    expect(settledCat({}, cat(choice()))).toEqual(cat(LITERAL_A));
  });

  it("baseEnumChoiceSettler keeps both where nothing is intersected with the choice", () => {
    expect(settledCat({}, withMode(choice()))).toEqual(withMode(BOTH));
  });

  it("baseEnumChoiceSettler keeps both where the parts have nothing at the steps", () => {
    const cat = (mode: IrType) => irIntersection([STRING, withMode(mode)]);

    expect(settledCat({}, cat(choice()))).toEqual(cat(BOTH));
  });
});

describe("baseEnumChoiceSettler: the steps from an intersection to the choice", () => {
  it("baseEnumChoiceSettler reads a record value by its index signature", () => {
    const pet = withMode(irReference("PetMode"));
    const map = (mode: IrType) =>
      irObject([
        property("mode", STRING),
        irStringIndexSignature("key", irIntersection([schemaOf("Pet"), withMode(mode)])),
      ]);

    expect(settledCat({ Pet: pet }, map(choice()))).toEqual(map(MEMBERS));
  });

  it("baseEnumChoiceSettler reads the value of a record by the index step", () => {
    const pet = irObject([irStringIndexSignature("key", withMode(irReference("PetMode")))]);
    const record = (mode: IrType) =>
      irObject([irStringIndexSignature("key", withMode(mode)), property("mode", LITERALS_RAW)]);
    const cat = (mode: IrType) => irIntersection([schemaOf("Pet"), record(mode)]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads the value of a Record type by the index step", () => {
    const pet = irRecord(STRING, withMode(irReference("PetMode")));
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irObject([irStringIndexSignature("key", withMode(mode))])]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads an array element by the element step", () => {
    const pet = irArray(withMode(irReference("PetMode")));
    const cat = (mode: IrType) => irIntersection([schemaOf("Pet"), irArray(withMode(mode))]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a tuple element by its index", () => {
    const pet = irTuple([irTupleElement(LITERALS_RAW), irTupleElement(irReference("PetMode"))]);
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irTuple([irTupleElement(STRING), irTupleElement(mode)])]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a rest element of a tuple by the element step", () => {
    const pet = irArray(irReference("PetMode"));
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irTuple([irTupleElement(irArray(mode), true)])]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler finds no member of an array or an enum at a property step", () => {
    const others = { Pet: withMode(irArray(irReference("PetMode"))), Raw: withMode(STRING) };
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), schemaOf("Raw"), withMode(withMode(mode))]);

    expect(settledCat(others, cat(choice()))).toEqual(cat(BOTH));
  });

  it("baseEnumChoiceSettler reads every variant of a union the choice is in", () => {
    const others = { Pet: withMode(irReference("PetMode")) };
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irUnion([withMode(mode), withMode(STRING)])]);

    expect(settledCat(others, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler keeps the members where each variant of a union prints its enum", () => {
    const pet = irUnion([withMode(irReference("PetMode")), withMode(irReference("OtherMode"))]);
    const cat = (mode: IrType) => irIntersection([schemaOf("Pet"), withMode(mode)]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler steps into each variant of a union below the intersection", () => {
    const inner = (mode: IrType) => irObject([property("inner", withMode(mode))]);
    const pet = irUnion([inner(irReference("PetMode")), inner(irReference("OtherMode"))]);
    const cat = (mode: IrType) => irIntersection([schemaOf("Pet"), inner(mode)]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads an index signature by the index step, not by its key", () => {
    const pet = irObject([
      property("key", withMode(LITERALS_RAW)),
      irStringIndexSignature("key", withMode(irReference("PetMode"))),
    ]);
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irObject([irStringIndexSignature("key", withMode(mode))])]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a choice inside a readonly type", () => {
    const cat = (mode: IrType) => irIntersection([schemaOf("Pet"), irReadonly(withMode(mode))]);

    expect(settledCat({ Pet: withMode(irReference("PetMode")) }, cat(choice()))).toEqual(
      cat(MEMBERS),
    );
  });

  it("baseEnumChoiceSettler reads a choice inside a generic type argument", () => {
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irReference("Readonly", [withMode(mode)])]);

    expect(settledCat({ Pet: withMode(irReference("PetMode")) }, cat(choice()))).toEqual(
      cat(MEMBERS),
    );
  });

  it("baseEnumChoiceSettler reads every place of a choice printed twice", () => {
    const shared = choice();
    const others = { Pet: withMode(irReference("PetMode")), Raw: withMode(LITERALS_RAW) };
    const cat = (first: IrType, second: IrType) =>
      irObject([
        property("one", irIntersection([schemaOf("Pet"), withMode(first)])),
        property("two", irIntersection([schemaOf("Raw"), withMode(second)])),
      ]);

    expect(settledCat(others, cat(shared, shared))).toEqual(cat(BOTH, BOTH));
  });

  it("baseEnumChoiceSettler reads a choice in a type alias", () => {
    const pet = withMode(irReference("PetMode"));
    const alias = (mode: IrType): IrDeclaration => ({
      kind: "typeAlias",
      name: "Cat",
      isExported: true,
      type: petAnd(mode),
      comments: [],
    });
    const declarations = [...declarationsOf({ Pet: pet }), alias(choice())];

    const settled = baseEnumChoiceSettler(declarations, CHOICES)(declarations);

    expect(settled[3]).toEqual(alias(MEMBERS));
  });

  it("baseEnumChoiceSettler steps into a place written with a string index", () => {
    const map = irObject([irStringIndexSignature("key", withMode(irReference("PetMode")))]);
    const recordValue = irIndexedAccess(schemaOf("Map"), irKeyword("string"));
    const cat = (mode: IrType) => irIntersection([recordValue, withMode(mode)]);

    expect(settledCat({ Map: map }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads the rest element of a tuple base by the element step", () => {
    const pet = irTuple([irTupleElement(irArray(withMode(irReference("PetMode"))), true)]);
    const cat = (mode: IrType) => irIntersection([schemaOf("Pet"), irArray(withMode(mode))]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a tuple index past the elements in the rest element", () => {
    const pet = irTuple([irTupleElement(irArray(irReference("PetMode")), true)]);
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irTuple([irTupleElement(STRING), irTupleElement(mode)])]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler reads a tuple element of an array base", () => {
    const pet = irArray(irReference("PetMode"));
    const cat = (mode: IrType) =>
      irIntersection([schemaOf("Pet"), irTuple([irTupleElement(mode)])]);

    expect(settledCat({ Pet: pet }, cat(choice()))).toEqual(cat(MEMBERS));
  });

  it("baseEnumChoiceSettler finds nothing inside an enum part", () => {
    const cat = (mode: IrType) =>
      irIntersection([irReference("OtherMode"), schemaOf("Pet"), withMode(mode)]);

    expect(settledCat({ Pet: withMode(irReference("PetMode")) }, cat(choice()))).toEqual(
      cat(MEMBERS),
    );
  });

  it("baseEnumChoiceSettler reads each intersection above the choice", () => {
    const others = { Pet: withMode(irReference("PetMode")), Raw: withMode(LITERALS_RAW) };
    const inner = (mode: IrType) => irIntersection([schemaOf("Raw"), withMode(mode)]);
    const cat = (mode: IrType) =>
      irIntersection([
        irObject([property("box", schemaOf("Pet"))]),
        irObject([property("box", inner(mode))]),
      ]);

    expect(settledCat(others, cat(choice()))).toEqual(cat(BOTH));
  });
});
