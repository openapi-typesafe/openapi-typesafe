import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type GeneratorOptions, type OpenAPI3 } from "../../src/index.js";
import { RecordingLogger } from "../fakes/cli-dependencies.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * A `oneOf` (or an `anyOf` that `anyof-properties` intersects) next to a schema's own keywords is
 * intersected with them, so its `$ref` variants are bases of the places in those keywords, as the
 * `$ref` items of an `allOf` are (ADR-021). A value must be a value of each variant it can be, so
 * it takes the form each variant admits it in: a variant's `--enum` members, a literal, or both.
 * A value one variant does not list may be another's.
 */

const CODE = "(ENUM_VALUES_NOT_INHERITED)";
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const objectOf = (properties: Record<string, unknown>) => ({ type: "object", properties });
const constMode = (value: string) => ({ properties: { mode: { const: value } } });
const SCHEMAS = {
  PetMode: { type: "string", enum: ["a", "b", "c"] },
  Pet: objectOf({ mode: ref("PetMode") }),
  Literal: objectOf({ mode: { const: "a" } }),
  Text: objectOf({ mode: { type: "string" } }),
};

async function run(schemas: Record<string, unknown>, fix: readonly string[] = []) {
  const document = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {} };
  const options = { enum: true, fix } as GeneratorOptions;
  const logger = new RecordingLogger();
  const ports = await defaultGeneratorPorts(options, logger);
  const full = { ...document, components: { schemas: { ...SCHEMAS, ...schemas } } };
  const { schema, ctx } = await createDocumentRun(full as unknown as OpenAPI3, options, ports);
  const output = astToString(transformSchema(schema, ctx));
  return { output, warnings: logger.messages("warn").filter((line) => line.endsWith(CODE)) };
}

/** The type of `mode` in the schema `name`, as printed. */
function modeOf(output: string, name: string): string | undefined {
  const start = output.indexOf(`        ${name}: `);
  return /mode\?: ([^;]+);/.exec(output.slice(start))?.[1];
}

/** Lines that fail to compile where `Cat`'s `mode` admits no value `value`. */
function expectAdmits(output: string, value: string): void {
  const check = [
    'type Mode = Exclude<components["schemas"]["Cat"]["mode"], undefined>;',
    `type TextOf<Value> = Value extends \`\${infer Text}\` ? Text : never;`,
    `const admitted: "${value}" extends TextOf<Mode> ? true : false = true;`,
  ].join("\n");
  expect(typeErrorsOf(`${output}\n${check}`)).toEqual([]);
}

describe("--enum $ref variants as bases", () => {
  it("openapiTS types a value by the members of a oneOf variant's enum", async () => {
    const cat = { oneOf: [ref("Pet")], ...constMode("c") };

    const { output, warnings } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe("PetMode.c");
    expectAdmits(output, "c");
    expect(warnings).toEqual([]);
  });

  it("openapiTS adds the literal where another variant admits any string", async () => {
    const cat = { oneOf: [ref("Pet"), ref("Text")], ...constMode("c") };

    const { output } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe('PetMode.c | "c"');
    expectAdmits(output, "c");
  });

  it("openapiTS types each value by the enum of the variant that lists it", async () => {
    const ip = objectOf({ kind: { type: "string", enum: ["ip"] } });
    const identity = objectOf({ kind: { type: "string", enum: ["identity"] } });
    const kind = { type: "string", enum: ["ip", "identity"] };
    const cat = { oneOf: [ref("Ip"), ref("Identity")], properties: { kind } };

    const { output, warnings } = await run({ Ip: ip, Identity: identity, Cat: cat });

    expect(output).toContain("kind?: IpKind | IdentityKind;");
    expect(warnings).toEqual([]);
  });

  it("openapiTS takes both forms where another variant lists the value as a literal", async () => {
    const cat = { oneOf: [ref("Pet"), ref("Literal")], ...constMode("a") };

    const { output } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe('PetMode.a | "a"');
    expectAdmits(output, "a");
  });

  it("openapiTS reads the variants of an allOf base", async () => {
    const pet = { oneOf: [ref("Pet")], ...constMode("c") };
    const cat = { allOf: [ref("Mid")], ...constMode("c") };

    const { output } = await run({ Mid: pet, Cat: cat });

    expect(modeOf(output, "Cat")).toBe("PetMode.c");
    expectAdmits(output, "c");
  });

  it("openapiTS takes both forms where the variants of an allOf base disagree", async () => {
    const mid = { oneOf: [ref("Pet"), ref("Literal")], ...constMode("a") };
    const cat = { allOf: [ref("Mid")], ...constMode("a") };

    const { output } = await run({ Mid: mid, Cat: cat });

    expect(modeOf(output, "Cat")).toBe('PetMode.a | "a"');
  });

  it("openapiTS reads a schema as a variant after it was read as an allOf base", async () => {
    const first = { allOf: [ref("Pet")], ...constMode("c") };
    const cat = { oneOf: [ref("Pet"), ref("Literal")], ...constMode("a") };

    const { output } = await run({ First: first, Cat: cat });

    expect(modeOf(output, "First")).toBe("PetMode.c");
    expect(modeOf(output, "Cat")).toBe('PetMode.a | "a"');
  });

  it("openapiTS reads the variants of a oneOf variant, each as a variant", async () => {
    const pet = { oneOf: [ref("Pet")], ...constMode("c") };
    const cat = { oneOf: [ref("Mid")], ...constMode("c") };

    const { output } = await run({ Mid: pet, Cat: cat });

    expect(modeOf(output, "Cat")).toBe('PetMode.c | "c"');
    expectAdmits(output, "c");
  });

  it("openapiTS reads an anyOf variant that anyof-properties intersects", async () => {
    const cat = { anyOf: [ref("Pet")], ...constMode("c") };

    const { output } = await run({ Cat: cat }, ["anyof-properties"]);

    expect(modeOf(output, "Cat")).toBe("PetMode.c");
  });

  it("openapiTS leaves an anyOf variant unread where the anyOf is a union", async () => {
    const cat = { anyOf: [ref("Pet")], ...constMode("c") };

    const { output } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe('"c"');
  });

  it("openapiTS reads the anyOf of a type list in its listed object type", async () => {
    const cat = { type: ["object", "null"], anyOf: [ref("Pet")], ...constMode("c") };

    const { output } = await run({ Cat: cat }, ["anyof-properties"]);

    expect(modeOf(output, "Cat")).toBe("PetMode.c");
  });

  it("openapiTS reads the variants of a type list base that anyof-properties intersects", async () => {
    const pet = { type: ["object", "null"], anyOf: [ref("Pet")], ...constMode("c") };
    const cat = { allOf: [ref("Mid")], ...constMode("c") };

    const { output } = await run({ Mid: pet, Cat: cat }, ["anyof-properties"]);

    expect(modeOf(output, "Cat")).toBe("PetMode.c");
  });

  it("openapiTS keeps the form of a value no variant lists next to one a variant lists", async () => {
    const cat = { oneOf: [ref("Pet")], properties: { mode: { enum: ["a", "z"] } } };

    const { output } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe("PetMode.a | CatMode.z");
  });

  it("openapiTS reads the allOf items of a variant as parts of that variant", async () => {
    const wrapped = { allOf: [ref("Pet")] };
    const cat = { oneOf: [ref("Wrapped"), ref("Text")], ...constMode("c") };

    const { output } = await run({ Wrapped: wrapped, Cat: cat });

    expect(modeOf(output, "Cat")).toBe('PetMode.c | "c"');
  });

  it("openapiTS leaves the variants of a union alone where nothing is intersected with it", async () => {
    const pet = objectOf({ mode: { oneOf: [ref("PetMode"), { type: "string" }] } });
    const cat = { allOf: [ref("Mid"), constMode("a")] };

    const { output } = await run({ Mid: pet, Cat: cat });

    expect(modeOf(output, "Cat")).toBe('"a"');
  });

  it("openapiTS keeps a value no variant lists without a warning", async () => {
    const cat = { oneOf: [ref("Pet")], ...constMode("z") };

    const { output, warnings } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe('"z"');
    expect(warnings).toEqual([]);
  });

  it("openapiTS reads the variants of a union only next to keywords it is intersected with", async () => {
    const pet = objectOf({ mode: { oneOf: [ref("PetMode"), { const: "z" }] } });
    const cat = { allOf: [ref("Mid"), constMode("a")] };

    const { output } = await run({ Mid: pet, Cat: cat });

    expect(modeOf(output, "Cat")).toBe("PetMode.a");
  });

  it("openapiTS warns of a value a base printed in its variants' forms does not list", async () => {
    const mid = { ...objectOf({ mode: { type: "string", enum: ["a", "b"] } }), oneOf: [ref("Pet")] };
    const cat = { allOf: [ref("Mid"), constMode("z")] };

    const { output, warnings } = await run({ Mid: mid, Cat: cat });

    expect(modeOf(output, "Cat")).toBe('"z"');
    expect(warnings).toHaveLength(1);
  });
});

describe("--enum inline variants as bases", () => {
  const OWN_C = objectOf({ mode: { type: "string", enum: ["c"] } });

  it("openapiTS types a value by the enum an inline variant of the place prints", async () => {
    const cat = { oneOf: [ref("Pet"), OWN_C], ...constMode("c") };

    const { output } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe("PetMode.c | CatOneOf1Mode");
    expectAdmits(output, "c");
  });

  it("openapiTS reads an inline variant of an allOf base at its pointer", async () => {
    const mid = { oneOf: [OWN_C], ...constMode("c") };
    const cat = { allOf: [ref("Mid")], ...constMode("c") };

    const { output } = await run({ Mid: mid, Cat: cat });

    expect(modeOf(output, "Cat")).toBe("MidOneOf0Mode");
    expectAdmits(output, "c");
  });

  it("openapiTS reads an inline variant of an inline allOf item where it is typed", async () => {
    const item = { oneOf: [OWN_C], ...constMode("c") };
    const cat = { allOf: [item], ...constMode("c") };

    const { output } = await run({ Cat: cat });

    expectAdmits(output, "c");
  });

  it("openapiTS reads each inline variant of the place as a variant of its own", async () => {
    const cat = { oneOf: [SCHEMAS.Text, OWN_C], ...constMode("c") };

    const { output } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe('"c" | CatOneOf1Mode');
  });

  it("openapiTS reads each inline variant of an allOf base as a variant of its own", async () => {
    const mid = { oneOf: [SCHEMAS.Text, OWN_C], ...constMode("c") };
    const cat = { allOf: [ref("Mid")], ...constMode("c") };

    const { output } = await run({ Mid: mid, Cat: cat });

    expect(modeOf(output, "Cat")).toBe('"c" | MidOneOf1Mode');
  });

  it("openapiTS types each value only by the inline variants that list it", async () => {
    const only = (value: string) => objectOf({ mode: { type: "string", enum: [value] } });
    const mode = { type: "string", enum: ["a", "c"] };
    const cat = { oneOf: [only("a"), only("c")], properties: { mode } };

    const { output } = await run({ Cat: cat });

    expect(modeOf(output, "Cat")).toBe("CatOneOf0Mode | CatOneOf1Mode");
    expectAdmits(output, "a");
  });

  it("openapiTS keeps a value an inline variant leaves out where no variant lists it", async () => {
    const kind = { type: "string", enum: ["x"] };
    const cat = { allOf: [{ const: "x" }, kind], oneOf: [{ enum: [] }] };

    const { output } = await run({ Cat: cat });

    expect(output).toContain("Cat: (Cat & Cat) & CatOneOf0;");
  });

  it("openapiTS keeps the order of the values where the variants change no form", async () => {
    const cat = { allOf: [{ enum: [null, "x"] }], oneOf: [{ enum: [] }] };

    const { output } = await run({ Cat: cat });

    expect(output).toContain('Cat: (null | "x") & CatOneOf0;');
  });

  it("openapiTS reads an anyOf inline variant that anyof-properties intersects", async () => {
    const cat = { anyOf: [ref("Pet"), OWN_C], ...constMode("c") };

    const { output } = await run({ Cat: cat }, ["anyof-properties"]);

    expect(modeOf(output, "Cat")).toBe("PetMode.c | CatAnyOf1Mode");
  });
});

describe("--enum a base two variants share", () => {
  const WRAPPERS = { First: { allOf: [ref("Pet")] }, Second: { allOf: [ref("Pet")] } };
  const nullable = (values: readonly string[]) => ({
    type: ["string", "null"],
    enum: [...values, null],
  });
  const KIND_A_B = { type: "string", enum: ["a", "b"] };
  // A base that prints literals (its enum lists null), shared by both variants: the first reads
  // it inside an inline `allOf`, the second narrows it to "b" by an inline item.
  const SHARED_LITERALS = {
    Base: objectOf({ mode: nullable(["a", "b"]) }),
    CatBase: objectOf({ mode: nullable(["a"]) }),
    CatPet: { allOf: [ref("CatBase"), { allOf: [ref("Base")] }] },
    DogPet: { allOf: [ref("Base"), objectOf({ mode: { type: "string", enum: ["b"] } })] },
  };

  it("openapiTS reads a base two variants share for each of them", async () => {
    const cat = { oneOf: [ref("First"), ref("Second")], ...constMode("c") };

    const { output } = await run({ ...WRAPPERS, Cat: cat });

    expect(modeOf(output, "Cat")).toBe("PetMode.c");
    expectAdmits(output, "c");
  });

  it("openapiTS types a value only one sharing variant admits as that variant prints it", async () => {
    const shared = SHARED_LITERALS;
    const cat = { oneOf: [ref("CatPet"), ref("DogPet")], properties: { mode: KIND_A_B } };

    const { output } = await run({ ...shared, Cat: cat });

    expect(modeOf(output, "Cat")).toBe('"a" | "b"');
    expectAdmits(output, "a");
    expectAdmits(output, "b");
  });

  it("openapiTS types a value alike in either order of the variants that share a base", async () => {
    const forward = { oneOf: [ref("CatPet"), ref("DogPet")], properties: { mode: KIND_A_B } };
    const backward = { oneOf: [ref("DogPet"), ref("CatPet")], properties: { mode: KIND_A_B } };

    const first = await run({ ...SHARED_LITERALS, Cat: forward });
    const second = await run({ ...SHARED_LITERALS, Cat: backward });

    expect(modeOf(second.output, "Cat")).toBe(modeOf(first.output, "Cat"));
  });
});

describe("--enum choices of other places next to a variant's", () => {
  it("openapiTS keeps the members of an allOf base where two bases disagree", async () => {
    const both = { allOf: [ref("Pet"), ref("Literal"), constMode("a")] };
    const cat = { oneOf: [ref("Pet")], ...constMode("c") };

    const { output } = await run({ Both: both, Cat: cat });

    expect(modeOf(output, "Both")).toBe("PetMode.a");
  });
});
