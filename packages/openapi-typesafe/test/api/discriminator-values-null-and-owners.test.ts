import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * The `discriminator-values` fix with a member that allows `null` too, a member of two owners,
 * and an owner whose property is a `--enum` enum (ADR-021, ADR-024).
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const FIX = { fix: ["discriminator-values"] } as const;
const ADDED = "discriminator enum property added by openapi-typesafe";

function documentWith(schemas: Record<string, unknown>, version = "3.1.0"): OpenAPI3 {
  const components = { schemas };
  const info = { title: "t", version: "1" };
  return { openapi: version, info, paths: {}, components } as OpenAPI3;
}

async function generate(
  schemas: Record<string, unknown>,
  options: OpenAPITSOptions,
  version?: string,
): Promise<string> {
  const document = documentWith(structuredClone(schemas), version);
  return astToString(await openapiTS(document, { silent: true, ...options }));
}

/** The members of `name`'s type, from its line to the line that closes it. */
function schemaText(output: string, name: string): string {
  const start = output.indexOf(`        ${name}: `);
  return output.slice(start, output.indexOf("\n        };", start));
}

/** Lines that fail to compile where `schema["kind"]` is `never`. */
function admitsKind(schema: string): string {
  return [
    `type Kind${schema} = components["schemas"]["${schema}"]["kind"];`,
    `const admitted${schema}: [Kind${schema}] extends [never] ? false : true = true;`,
  ].join("\n");
}

function owner(mapping: Record<string, string>) {
  const entries = Object.entries(mapping).map(([value, name]) => [value, ref(name).$ref]);
  const mapped = Object.fromEntries(entries);
  const members = [...new Set(Object.values(mapping))].map(ref);
  return { oneOf: members, discriminator: { propertyName: "kind", mapping: mapped } };
}

const member = (kind: Record<string, unknown>) => ({ type: "object", properties: { kind } });

describe("discriminator-values fix, a member that allows null", () => {
  const pet = owner({ cat: "Cat", dog: "Dog" });
  const cat = member({ type: "string", enum: ["cat"] });

  it("openapiTS keeps the added property where a 3.0 member is nullable", async () => {
    const dog = member({ type: "string", nullable: true, enum: ["dog"] });

    const output = await generate({ Pet: pet, Cat: cat, Dog: dog }, FIX, "3.0.3");

    expect(schemaText(output, "Dog")).toContain(ADDED);
    expect(schemaText(output, "Dog")).toContain('kind: "dog";');
    expect(schemaText(output, "Cat")).not.toContain(ADDED);
  });

  it("openapiTS keeps the added property where a member's type list has null", async () => {
    const dog = member({ type: ["string", "null"], enum: ["dog"] });

    const output = await generate({ Pet: pet, Cat: cat, Dog: dog }, FIX);

    expect(schemaText(output, "Dog")).toContain(ADDED);
  });

  it("openapiTS keeps the added property where a member's enum lists null", async () => {
    const dog = member({ enum: ["dog", null] });

    const output = await generate({ Pet: pet, Cat: cat, Dog: dog }, FIX);

    expect(schemaText(output, "Dog")).toContain(ADDED);
  });

  it("openapiTS counts a nullable const as its value alone", async () => {
    // A `const` is one value: `nullable` widens no `const` (it applies to `type` only).
    const dog = member({ const: "dog", nullable: true });

    const output = await generate({ Pet: pet, Cat: cat, Dog: dog }, FIX, "3.0.3");

    expect(schemaText(output, "Dog")).not.toContain(ADDED);
  });
});

describe("discriminator-values fix, a member of two owners", () => {
  const cat = { type: "object", properties: { kind: { const: "cat" }, name: { type: "string" } } };
  const schemas = {
    Pet: owner({ cat: "Cat", dog: "Dog" }),
    Animal: owner({ feline: "Cat" }),
    Cat: cat,
    Dog: member({ const: "dog" }),
  };

  it("openapiTS types the member by the values of both owners", async () => {
    const output = await generate(schemas, FIX);

    expect(schemaText(output, "Cat")).toContain('kind: "cat" | "feline";');
    expect(typeErrorsOf(`${output}\n${admitsKind("Cat")}`)).toEqual([]);
  });

  it("openapiTS types the member alike whatever the owners' order", async () => {
    const reversed = { Animal: schemas.Animal, Pet: schemas.Pet, Cat: cat, Dog: schemas.Dog };

    const output = await generate(reversed, FIX);

    // The same values; a union lists them in the order the document gives the owners.
    expect(schemaText(output, "Cat")).toContain('kind: "feline" | "cat";');
  });

  it("openapiTS joins the owners' values where the member declares none", async () => {
    const plain = { type: "object", properties: { name: { type: "string" } } };

    const output = await generate({ ...schemas, Cat: plain }, FIX);

    expect(schemaText(output, "Cat")).toContain('kind: "cat" | "feline";');
  });
});

describe("discriminator-values fix, an owner's --enum property and a nullable member", () => {
  const schemas = {
    PetType: { type: "string", enum: ["cat", "dog"] },
    Pet: {
      type: "object",
      required: ["kind"],
      properties: { kind: ref("PetType") },
      discriminator: {
        propertyName: "kind",
        mapping: { cat: ref("Cat").$ref, dog: ref("Dog").$ref },
      },
    },
    Cat: { allOf: [ref("Pet"), member({ type: ["string", "null"], enum: ["cat", null] })] },
    Dog: { allOf: [ref("Pet"), member({ const: "dog" })] },
  };

  it("openapiTS types the member's values by the owner's enum members", async () => {
    const output = await generate(schemas, { enum: true, ...FIX });

    expect(schemaText(output, "Cat")).toContain("kind?: PetType.cat | null;");
    expect(typeErrorsOf(`${output}\n${admitsKind("Cat")}\n${admitsKind("Dog")}`)).toEqual([]);
  });

  it("openapiTS types the member by the property's enum without the fix", async () => {
    const output = await generate(schemas, { enum: true });

    expect(typeErrorsOf(`${output}\n${admitsKind("Cat")}\n${admitsKind("Dog")}`)).toEqual([]);
  });

  it("openapiTS types an owner's enum member alike where the member is not nullable", async () => {
    const plain = { ...schemas, Cat: { allOf: [ref("Pet"), member({ enum: ["cat"] })] } };

    const output = await generate(plain, { enum: true, ...FIX });

    expect(schemaText(output, "Cat")).toContain("kind: PetType.cat;");
    expect(typeErrorsOf(`${output}\n${admitsKind("Cat")}`)).toEqual([]);
  });
});
