import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type GeneratorOptions, type OpenAPI3 } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * The unions a place intersects beyond its own `oneOf` (ADR-021): the union that is an `allOf`
 * item's whole type, a union inside a variant, and the variants of a base whose own values took
 * the variants' forms. A value takes the form of each variant that lists it, so no variant leaves
 * it `never`. A place whose values then read exactly as the union next to it prints that once.
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const enumOf = (values: string[]) => ({ type: "string", enum: values });
const withS = (s: unknown) => ({ properties: { s } });
const OWN_AB = { type: "object", properties: { s: enumOf(["a", "b"]) } };
const VARIANTS_AB = [withS(enumOf(["a"])), withS(enumOf(["b"]))];
const SCHEMA_R = 'components["schemas"]["R"]';
const SCHEMA_X = 'components["schemas"]["X"]';

async function generate(schemas: Record<string, unknown>): Promise<string> {
  const info = { title: "t", version: "1" };
  const document = { openapi: "3.1.0", info, paths: {}, components: { schemas } } as OpenAPI3;
  const options = { silent: true, enum: true } as GeneratorOptions;
  const ports = await defaultGeneratorPorts(options);
  const { schema, ctx } = await createDocumentRun(document, options, ports);
  return astToString(transformSchema(schema, ctx));
}

/** The printed type of the component schema `name`, on its first line. */
function typeOf(output: string, name: string): string | undefined {
  return new RegExp(`^ {8}${name}: (.+);$`, "m").exec(output)?.[1];
}

/** Lines that fail to compile where `name`'s property `s` admits none of `values`. */
function expectAdmits(output: string, name: string, values: readonly string[]): void {
  const check = [
    `type S = NonNullable<components["schemas"]["${name}"]["s"]>;`,
    `type TextOf<Value> = Value extends \`\${infer Text}\` ? Text : never;`,
    ...values.map((value, index) => `const admits${index}: "${value}" extends TextOf<S> ? true : false = true;`),
  ].join("\n");
  expect(typeErrorsOf(`${output}\n${check}`)).toEqual([]);
}

describe("--enum a place that reads as the union next to it", () => {
  it("openapiTS prints a value list typed by its only variant's enum once", async () => {
    const output = await generate({ Root: { allOf: [{ enum: ["x"] }], oneOf: [{ enum: ["x"] }] } });

    expect(typeOf(output, "Root")).toBe("RootOneOf0");
  });

  it("openapiTS prints a value list typed by each variant's enum once", async () => {
    const root = { allOf: [{ enum: ["x", "y"] }], oneOf: [{ enum: ["x"] }, { enum: ["y"] }] };

    const output = await generate({ Root: root });

    expect(typeOf(output, "Root")).toBe("RootOneOf0 | RootOneOf1");
  });

  it("openapiTS prints a property typed by its variant's enum once", async () => {
    const p = { allOf: [{ enum: ["x"] }], oneOf: [{ enum: ["x"] }] };

    const output = await generate({ Obj: { type: "object", properties: { p } } });

    expect(output).toContain("p?: ObjPOneOf0;");
  });

  it("openapiTS keeps the other parts of an intersection with its union", async () => {
    const root = { type: "string", allOf: [{ enum: ["x"] }], oneOf: [{ enum: ["x"] }] };

    const output = await generate({ Root: root });

    expect(typeOf(output, "Root")).toBe("string & RootOneOf0");
  });

  it("openapiTS keeps the parts no variant types as the document writes them", async () => {
    const output = await generate({ Two: { allOf: [{ enum: ["x"] }, { enum: ["x"] }] } });

    expect(typeOf(output, "Two")).toBe("Two & Two");
  });

  it("openapiTS keeps a value list that prints otherwise than the union", async () => {
    const root = { allOf: [{ enum: ["x", "y"] }], oneOf: [{ enum: ["x"] }] };

    const output = await generate({ Root: root });

    expect(typeOf(output, "Root")).toBe("(RootOneOf0 | Root.y) & RootOneOf0");
  });

  it("openapiTS keeps a member of fewer values than the union's enum", async () => {
    const output = await generate({ Root: { allOf: [{ enum: ["x"] }], oneOf: [{ enum: ["x", "y"] }] } });

    expect(typeOf(output, "Root")).toBe("RootOneOf0.x & RootOneOf0");
  });

  it("openapiTS keeps a $ref part that the union repeats", async () => {
    const output = await generate({ R: { enum: ["x"] }, Root: { allOf: [ref("R")], oneOf: [ref("R")] } });

    expect(typeOf(output, "Root")).toBe(`${SCHEMA_R} & ${SCHEMA_R}`);
  });
});

describe("--enum unions of allOf items as variants", () => {
  it("openapiTS types a value by a $ref item's union variant", async () => {
    const schemas = { U: { oneOf: VARIANTS_AB }, Cat: { allOf: [ref("U"), withS({ const: "a" })] } };

    const output = await generate(schemas);

    expect(output).toContain("s?: UOneOf0S;");
    expectAdmits(output, "Cat", ["a"]);
  });

  it("openapiTS types a value by an inline item's union variant", async () => {
    const cat = { allOf: [{ oneOf: VARIANTS_AB }, withS({ const: "a" })] };

    const output = await generate({ Cat: cat });

    expect(output).toContain("s?: CatOneOf0S;");
    expectAdmits(output, "Cat", ["a"]);
  });

  it("openapiTS types own keywords by the union of an allOf base", async () => {
    const schemas = { U: { oneOf: VARIANTS_AB }, Cat: { ...OWN_AB, allOf: [ref("U")] } };

    const output = await generate(schemas);

    expectAdmits(output, "Cat", ["a", "b"]);
  });

  it("openapiTS keeps the enum of an earlier item's variant where a later item lists it", async () => {
    const earlier = { oneOf: [withS(enumOf(["x"]))] };

    const output = await generate({ Cat: { allOf: [earlier, withS(enumOf(["x"]))] } });

    expect(output.match(/s\?: CatS;/g)).toHaveLength(2);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a literal by a later item's enum that an earlier item's union takes", async () => {
    const earlier = { oneOf: [withS(enumOf(["x"]))] };
    const cat = { allOf: [earlier, withS({ const: "x" }), withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatS;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a literal by an earlier item's union where a later item lists no enum", async () => {
    const earlier = { oneOf: [withS(enumOf(["x"]))] };
    const cat = { allOf: [earlier, withS({ const: "x" }), withS({ type: "string" })] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatOneOf0S;/g)).toHaveLength(2);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a literal by an earlier item's union next to the place's own union", async () => {
    const earlier = { oneOf: [withS(enumOf(["x"]))] };
    const own = [withS({ type: "string" }), withS(enumOf(["y"]))];

    const output = await generate({ Cat: { allOf: [earlier, withS({ const: "x" })], oneOf: own } });

    expect(output.match(/s\?: CatOneOf0S;/g)).toHaveLength(2);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a literal by an earlier item's union an earlier enum item takes", async () => {
    const union = { oneOf: [withS(enumOf(["x"]))] };
    const cat = { allOf: [withS(enumOf(["x"])), union, withS({ const: "x" })] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatOneOf0S;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types an item as a later item's variant prints, retyped by a third item's $ref", async () => {
    const third = withS({ oneOf: [ref("Mode")] });
    const cat = { allOf: [withS(enumOf(["a"])), { anyOf: [withS(enumOf(["a"]))] }, third] };

    const output = await generate({ Mode: enumOf(["a", "c"]), Cat: cat });

    expect(output.match(/s\?: Mode\.a;/g)).toHaveLength(2);
    expectAdmits(output, "Cat", ["a"]);
  });

  it("openapiTS types an item as a later item's variant prints, retyped by a third item's enum", async () => {
    const cat = { allOf: [withS(enumOf(["x"])), { anyOf: [withS(enumOf(["x"]))] }, withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatS;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a literal as an earlier item's variant prints, retyped by an item between", async () => {
    const cat = { allOf: [{ anyOf: [withS(enumOf(["x"]))] }, withS(enumOf(["x"])), withS({ const: "x" })] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatS;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value as a variant prints that a later part retypes, in that part's form", async () => {
    const later = withS({ oneOf: [ref("Mode")] });
    const cat = { allOf: [withS(enumOf(["a", "c"])), { anyOf: [withS(enumOf(["a", "c"]))] }, later] };

    const output = await generate({ Mode: enumOf(["a", "c"]), Cat: cat });

    expect(output.match(/s\?: Mode;/g)).toHaveLength(2);
    expectAdmits(output, "Cat", ["a", "c"]);
  });

  it("openapiTS types a value by a variant's own enum where a part before the variant lists it", async () => {
    const cat = { allOf: [withS(enumOf(["x"])), withS(enumOf(["x"])), { anyOf: [withS(enumOf(["x"]))] }] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatAnyOf0S;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a nested item's union where a later item lists it", async () => {
    const nested = { allOf: [{ anyOf: [withS(enumOf(["x"]))] }] };
    const cat = { allOf: [withS(enumOf(["x"])), nested, withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatS;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a nested item's union where the nested item lists it after", async () => {
    const nested = { allOf: [{ anyOf: [withS(enumOf(["x"]))] }, withS(enumOf(["x"]))] };
    const cat = { allOf: [withS(enumOf(["x"])), nested, withS({ type: "string" })] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatS;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a nested item's union where an outer item lists it before", async () => {
    const nested = { allOf: [withS({ type: "string" }), { anyOf: [withS(enumOf(["x"]))] }] };
    const cat = { allOf: [withS(enumOf(["x"])), nested] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatAnyOf0S;/g)).toHaveLength(2);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a nested item's union where the nested item lists it before", async () => {
    const nested = { allOf: [withS(enumOf(["x"])), { anyOf: [withS(enumOf(["x"]))] }] };
    const cat = { allOf: [withS({ type: "string" }), nested, withS({ const: "x" })] };

    const output = await generate({ Cat: cat });

    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a nested item's union where a later outer item lists it", async () => {
    const nested = { allOf: [withS(enumOf(["x"])), { anyOf: [withS(enumOf(["x"]))] }] };
    const cat = { allOf: [nested, withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expect(output.match(/s\?: CatS;/g)).toHaveLength(3);
    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a property's own union where a later item lists it", async () => {
    const own = withS({ enum: ["x"], allOf: [{ type: "string" }], oneOf: [{ enum: ["x"] }] });
    const cat = { allOf: [own, withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a nested union where a later item lists it", async () => {
    const variant = { allOf: [{ anyOf: [withS(enumOf(["x"]))] }] };
    const cat = { allOf: [withS(enumOf(["x"])), { anyOf: [variant] }, withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a property's union where a later item lists it", async () => {
    const own = withS({ type: "string", oneOf: [{ enum: ["x"] }] });
    const cat = { allOf: [withS(enumOf(["x"])), own, withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by a variant of a union inside a property where a later item lists it", async () => {
    const property = { type: "object", properties: { t: { anyOf: [enumOf(["x"])] } } };
    const withT = (t: unknown) => ({ properties: { s: { type: "object", properties: { t } } } });
    const cat = { allOf: [withT(enumOf(["x"])), withS(property), withT(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expect(output.match(/t\?: CatST;/g)).toHaveLength(3);
  });

  it("openapiTS types a value by a variant of a union inside a variant where a later item lists it", async () => {
    const variant = { type: "object", anyOf: [withS(enumOf(["x"]))] };
    const cat = { allOf: [withS(enumOf(["x"])), { anyOf: [variant] }, withS(enumOf(["x"]))] };

    const output = await generate({ Cat: cat });

    expectAdmits(output, "Cat", ["x"]);
  });

  it("openapiTS types a value by the variants of a variant's own union", async () => {
    const inner = { oneOf: [{ enum: ["x"] }, { enum: ["y"] }] };
    const schemas = { U: { oneOf: [inner, { enum: ["z"] }] }, Root: { allOf: [ref("U"), { enum: ["y"] }] } };

    const output = await generate(schemas);

    expect(typeOf(output, "Root")).toBe('components["schemas"]["U"] & UOneOf0OneOf1');
  });

  it("openapiTS types a value by a $ref variant of an earlier item's union", async () => {
    const root = { allOf: [{ oneOf: [ref("X"), { enum: ["y"] }] }, { enum: ["x"] }] };

    const output = await generate({ X: { enum: ["x"] }, Root: root });

    expect(typeOf(output, "Root")).toBe(`(${SCHEMA_X} | RootOneOf1) & X`);
  });

  it("openapiTS types a value by a $ref item of an earlier item's union variant", async () => {
    const root = { allOf: [{ oneOf: [{ allOf: [ref("X")] }, { enum: ["y"] }] }, { enum: ["x"] }] };

    const output = await generate({ X: { enum: ["x"] }, Root: root });

    expect(typeOf(output, "Root")).toBe(`(${SCHEMA_X} | RootOneOf1) & X`);
  });

  it("openapiTS types a property by a $ref variant of an earlier item's union", async () => {
    const p = { allOf: [{ oneOf: [ref("X"), { enum: ["y"] }] }, { enum: ["x"] }] };

    const output = await generate({ X: { enum: ["x"] }, Obj: { type: "object", properties: { p } } });

    expect(output).toContain(`p?: (${SCHEMA_X} | ObjPOneOf1) & X;`);
  });

  it("openapiTS types an item's union variant by the place's own variant once", async () => {
    const root = { allOf: [{ anyOf: [{ enum: ["x"] }] }], oneOf: [{ enum: ["x"] }] };

    const output = await generate({ Root: root });

    expect(typeOf(output, "Root")).toBe("RootOneOf0");
  });

  it("openapiTS reads the anyOf of an item whose whole type is the union", async () => {
    const cat = { allOf: [{ anyOf: VARIANTS_AB }, withS({ const: "b" })] };

    const output = await generate({ Cat: cat });

    expect(output).toContain("s?: CatAnyOf1S;");
    expectAdmits(output, "Cat", ["b"]);
  });
});

describe("--enum unions inside variants", () => {
  const nested = { ...OWN_AB, oneOf: [{ allOf: [{ oneOf: VARIANTS_AB }] }, withS(enumOf(["b"]))] };

  it("openapiTS types a value by the variants of a union inside a variant", async () => {
    const output = await generate({ Nested: nested });

    expect(output).toContain("s?: NestedOneOf0OneOf0S | NestedOneOf0OneOf1S | NestedOneOf1S;");
    expectAdmits(output, "Nested", ["a", "b"]);
  });

  it("openapiTS types a value by a union variant that is a union itself", async () => {
    const own = { ...OWN_AB, oneOf: [{ oneOf: VARIANTS_AB }] };

    const output = await generate({ Own: own });

    expectAdmits(output, "Own", ["a", "b"]);
  });
});

describe("--enum a child of a base whose values took its variants' forms", () => {
  const inlinePet = { ...OWN_AB, oneOf: VARIANTS_AB };

  it("openapiTS types a child's value as the base's inline variants print it", async () => {
    const child = { allOf: [ref("Pet"), withS({ const: "b" })] };

    const output = await generate({ Pet: inlinePet, Child: child });

    expect(output).toContain("s?: PetOneOf1S;");
    expectAdmits(output, "Child", ["b"]);
  });

  it("openapiTS types a child's value as the base's $ref variants print it", async () => {
    const schemas = {
      Cat: { type: "object", properties: { s: enumOf(["a"]) } },
      Dog: { type: "object", properties: { s: enumOf(["b"]) } },
      Pet: { ...OWN_AB, oneOf: [ref("Cat"), ref("Dog")] },
      Child: { allOf: [ref("Pet"), withS({ const: "b" })] },
    };

    const output = await generate(schemas);

    expect(output).toContain("s?: DogS;");
    expectAdmits(output, "Child", ["b"]);
  });

  it("openapiTS types a child's value as the base's nested variants print it", async () => {
    const nested = { ...OWN_AB, oneOf: [{ allOf: [{ oneOf: VARIANTS_AB }] }, withS(enumOf(["b"]))] };
    const child = { allOf: [ref("Nested"), withS({ const: "b" })] };

    const output = await generate({ Nested: nested, Child: child });

    expect(output).toContain("s?: NestedOneOf0OneOf1S | NestedOneOf1S;");
    expectAdmits(output, "Child", ["b"]);
  });

  it("openapiTS types a child's value by its base's variants, not by its own union", async () => {
    const child = { allOf: [ref("Pet"), withS({ const: "b" })], oneOf: [withS({ type: "string" })] };

    const output = await generate({ Pet: inlinePet, Child: child });

    expect(output).toContain("s?: PetOneOf1S;");
    expect(output).not.toContain("PetS.b");
  });

  it("openapiTS types a child's value by a $ref item of the base's variant", async () => {
    const schemas = {
      Cat: { type: "object", properties: { s: enumOf(["a"]) } },
      Dog: { type: "object", properties: { s: enumOf(["b"]) } },
      Pet: { ...OWN_AB, oneOf: [{ allOf: [ref("Cat")] }, ref("Dog")] },
      Child: { allOf: [ref("Pet"), withS({ const: "a" })] },
    };

    const output = await generate(schemas);

    expect(output).toContain("s?: CatS;");
    expectAdmits(output, "Child", ["a"]);
  });

  it("openapiTS types a child's value by a $ref variant an earlier base's union shares", async () => {
    const schemas = {
      Cat: { type: "object", properties: { s: enumOf(["a"]) } },
      Dog: { type: "object", properties: { s: enumOf(["b"]) } },
      Pet: { oneOf: [ref("Cat")] },
      Animal: { ...OWN_AB, oneOf: [ref("Cat"), ref("Dog")] },
      Child: { allOf: [ref("Pet"), ref("Animal"), withS({ const: "a" })] },
    };

    const output = await generate(schemas);

    expect(output).toContain("s?: CatS;");
    expectAdmits(output, "Child", ["a"]);
  });

  it("openapiTS types a child's value as a literal where the base's variants print it so", async () => {
    const pet = { ...OWN_AB, oneOf: [withS({ const: "a" }), withS({ const: "b" })] };
    const child = { allOf: [ref("Pet"), withS({ const: "b" })] };

    const output = await generate({ Pet: pet, Child: child });

    expect(output).toContain('s?: "b";');
    expectAdmits(output, "Child", ["b"]);
  });

  it("openapiTS keeps the form of a value the base does not list, though a variant does", async () => {
    const pet = { type: "object", properties: { s: enumOf(["a"]) }, oneOf: [withS(enumOf(["a", "c"]))] };
    const child = { allOf: [ref("Pet"), withS({ const: "c" })] };

    const output = await generate({ Pet: pet, Child: child });

    expect(output).toContain('s?: "c";');
  });

  it("openapiTS keeps the base's member where its variants keep the value's form", async () => {
    const pet = { ...OWN_AB, oneOf: [withS({ type: "string" })] };
    const child = { allOf: [ref("Pet"), withS({ const: "b" })] };

    const output = await generate({ Pet: pet, Child: child });

    expect(output).toContain("s?: PetS.b;");
    expectAdmits(output, "Child", ["b"]);
  });

  it("openapiTS keeps the base's member where no variant lists the value", async () => {
    const pet = { ...OWN_AB, oneOf: [withS(enumOf(["a"]))] };
    const child = { allOf: [ref("Pet"), withS({ const: "b" })] };

    const output = await generate({ Pet: pet, Child: child });

    expect(output).toContain("s?: PetS.b;");
  });
});
