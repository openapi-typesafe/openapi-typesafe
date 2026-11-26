import ts from "typescript";
import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import {
  astToString,
  type GeneratorOptions,
  type OpenAPI3,
  type OpenAPITSIrOptions,
  type OpenAPITSOptions,
} from "../../src/index.js";
import { RecordingDeprecations } from "../fakes/recording-deprecations.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * `--enum` values next to a base are typed by the base's enum members only where the base is
 * printed as that enum: a user callback or `--exclude-deprecated` may print it otherwise, and its
 * members would then leave the place `never` (ADR-021).
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const enumOf = (values: unknown[]) => ({ type: "string", enum: values });
const objectOf = (properties: Record<string, unknown>) => ({ type: "object", properties });
const cat = (properties: Record<string, unknown>) => ({
  allOf: [ref("Pet"), objectOf(properties)],
});

const SCHEMAS = "#/components/schemas";
const PET_PATH = `${SCHEMAS}/Pet`;
const PET_MODE_PATH = "#/components/schemas/Pet/mode";
const LITERALS = '"a" | "b" | "c"';
const LITERALS_RAW = { kind: "raw", text: LITERALS } as const;
const LITERALS_MARK = "x-literals";
const MARKED_NAME = { type: "string", [LITERALS_MARK]: true };

function documentWith(schemas: Record<string, unknown>): OpenAPI3 {
  const components = { schemas };
  const info = { title: "t", version: "1" };
  return { openapi: "3.1.0", info, paths: {}, components } as OpenAPI3;
}

async function generate(
  schemas: Record<string, unknown>,
  options: OpenAPITSOptions | OpenAPITSIrOptions,
): Promise<string> {
  const document = documentWith(structuredClone(schemas));
  const runOptions = { silent: true, enum: true, ...options } as GeneratorOptions;
  // Legacy callbacks report their deprecation here, not on the test process.
  const deprecations = new RecordingDeprecations();
  const ports = { ...(await defaultGeneratorPorts(runOptions)), deprecations };
  const { schema, ctx } = await createDocumentRun(document, runOptions, ports);
  return astToString(transformSchema(schema, ctx));
}

/** Lines that fail to compile where `Cat[key]` has no value. */
function admits(key: string): string {
  return [
    `type Value = NonNullable<components["schemas"]["Cat"]["${key}"]>;`,
    "const admitted: [Value] extends [never] ? false : true = true;",
  ].join("\n");
}

function expectAdmits(output: string, key = "mode"): void {
  expect(typeErrorsOf(`${output}\n${admits(key)}`)).toEqual([]);
}

describe("--enum values next to a base a callback replaces", () => {
  const withRefEnum = {
    PetMode: enumOf(["a", "b", "c"]),
    Pet: objectOf({ mode: ref("PetMode") }),
    Cat: cat({ mode: { const: "a" } }),
  };
  const withInlineEnum = { Pet: objectOf({ mode: enumOf(["a", "b", "c"]) }), Cat: withRefEnum.Cat };

  it("openapiTS keeps a const literal where transform replaces the base's enum", async () => {
    const output = await generate(withRefEnum, {
      irCallbacks: true,
      transform: (_schema, meta) => (meta.path === `${SCHEMAS}/PetMode` ? LITERALS : undefined),
    });

    expect(output).toContain('mode?: "a";');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where postTransform wraps a copy of the place's type", async () => {
    const output = await generate(withRefEnum, {
      irCallbacks: true,
      transform: (_schema, meta) => (meta.path === `${SCHEMAS}/PetMode` ? LITERALS : undefined),
      postTransform: (type, meta) =>
        type.kind === "reference" && meta.path?.startsWith(`${SCHEMAS}/Cat`)
          ? { kind: "union", types: [{ ...type }, { kind: "keyword", keyword: "null" }] }
          : undefined,
    });

    expect(output).toContain('mode?: "a" | null;');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where postTransform wraps a structured clone of the type", async () => {
    const output = await generate(withRefEnum, {
      irCallbacks: true,
      transform: (_schema, meta) => (meta.path === `${SCHEMAS}/PetMode` ? LITERALS : undefined),
      postTransform: (type, meta) =>
        type.kind === "reference" && meta.path?.startsWith(`${SCHEMAS}/Cat`)
          ? { kind: "union", types: [structuredClone(type), { kind: "keyword", keyword: "null" }] }
          : undefined,
    });

    expect(output).toContain('mode?: "a" | null;');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where legacy postTransform wraps the place's node", async () => {
    const literals = ["a", "b", "c"].map((value) =>
      ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(value)),
    );
    const output = await generate(withRefEnum, {
      transform: (_schema, meta) =>
        meta.path === `${SCHEMAS}/PetMode` ? ts.factory.createUnionTypeNode(literals) : undefined,
      postTransform: (node, meta) =>
        meta.path?.startsWith(`${SCHEMAS}/Cat`) && ts.isTypeReferenceNode(node)
          ? ts.factory.createUnionTypeNode([node, ts.factory.createLiteralTypeNode(ts.factory.createNull())])
          : undefined,
    });

    expect(output).toContain('mode?: "a" | null;');
    expectAdmits(output);
  });

  it("openapiTS keeps the base's members where postTransform wraps a clone and the base stays", async () => {
    const output = await generate(withInlineEnum, {
      irCallbacks: true,
      postTransform: (type, meta) =>
        type.kind === "reference" && meta.path?.startsWith(`${SCHEMAS}/Cat`)
          ? { kind: "union", types: [structuredClone(type), { kind: "keyword", keyword: "null" }] }
          : undefined,
    });

    expect(output).toContain("mode?: PetMode.a | null;");
    expect(output).toContain("mode?: PetMode;");
    expectAdmits(output);
  });

  it("openapiTS types a clone that lost its values by every value chosen from the enum", async () => {
    const schemas = { ...withRefEnum, Dog: cat({ mode: { const: "b" } }) };
    const output = await generate(schemas, {
      irCallbacks: true,
      transform: (_schema, meta) => (meta.path === `${SCHEMAS}/PetMode` ? LITERALS : undefined),
      postTransform: (type, meta) => {
        if (type.kind !== "reference" || !meta.path?.startsWith(`${SCHEMAS}/Cat`)) {
          return undefined;
        }
        const { enumValues: _values, ...bare } = structuredClone(type);
        return { kind: "union", types: [bare, { kind: "keyword", keyword: "null" }] };
      },
    });

    expect(output).toContain('mode?: ("a" | "b") | null;');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where transform replaces Pet.mode", async () => {
    // A property's `transform` gets its object's location, so the schema marks the property.
    const marked = { ...enumOf(["a", "b", "c"]), [LITERALS_MARK]: true };
    const schemas = { Pet: objectOf({ mode: marked }), Cat: withRefEnum.Cat };

    const output = await generate(schemas, {
      irCallbacks: true,
      transform: (schema) => (LITERALS_MARK in schema ? LITERALS : undefined),
    });

    expect(output).toContain('mode?: "a";');
    expectAdmits(output);
  });

  it("openapiTS types a const as its literal where transform replaces the whole base", async () => {
    const output = await generate(withInlineEnum, {
      irCallbacks: true,
      transform: (_schema, meta) =>
        meta.path === "#/components/schemas/Pet" ? '{ mode?: "a" | "b" | "c" }' : undefined,
    });

    expect(output).toContain('mode?: "a";');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where postTransform replaces Pet.mode", async () => {
    const output = await generate(withInlineEnum, {
      irCallbacks: true,
      postTransform: (type, meta) => (meta.path === PET_MODE_PATH ? LITERALS : type),
    });

    expect(output).toContain('mode?: "a";');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where transformProperty replaces Pet.mode", async () => {
    const output = await generate(withInlineEnum, {
      irCallbacks: true,
      transformProperty: (property, _schema, meta) =>
        meta.path === PET_MODE_PATH ? { ...property, type: LITERALS_RAW } : undefined,
    });

    expect(output).toContain('mode?: "a";');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where transform replaces a base without type", async () => {
    const pet = { properties: { mode: enumOf(["a", "b", "c"]) } };
    const schemas = { Pet: pet, Cat: withRefEnum.Cat };

    const output = await generate(schemas, {
      irCallbacks: true,
      transform: (_schema, meta) => (meta.path === PET_PATH ? `{ mode?: ${LITERALS} }` : undefined),
    });

    expect(output).toContain('mode?: "a";');
    expectAdmits(output);
  });

  it("openapiTS keeps a const literal where transform replaces a base's array items", async () => {
    const properties = { mode: enumOf(["a", "b", "c"]) };
    const items = { type: "object", [LITERALS_MARK]: true, properties };
    const catItems = { type: "object", properties: { mode: { const: "a" } } };
    const schemas = {
      Pet: objectOf({ list: { type: "array", items } }),
      Cat: cat({ list: { type: "array", items: catItems } }),
    };

    const output = await generate(schemas, {
      irCallbacks: true,
      transform: (schema) => (LITERALS_MARK in schema ? `{ mode?: ${LITERALS} }` : undefined),
    });

    expect(output).toContain('mode?: "a";');
    expect(output).not.toContain("Mode.a");
  });

  it("openapiTS keeps a const literal where transformProperty replaces $ref Pet.mode", async () => {
    const output = await generate(withRefEnum, {
      irCallbacks: true,
      transformProperty: (property, _schema, meta) =>
        meta.path === PET_MODE_PATH ? { ...property, type: LITERALS_RAW } : undefined,
    });

    expect(output).toContain('mode?: "a";');
    expectAdmits(output);
  });

  it("openapiTS keeps the base's members where a callback returns a copy of the type", async () => {
    const output = await generate(withInlineEnum, {
      irCallbacks: true,
      postTransform: (type) => ({ ...type }),
      transformProperty: (property) => ({ ...property }),
    });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmits(output);
  });

  it("openapiTS keeps the base's members where a callback replaces another property", async () => {
    const schemas = {
      Pet: objectOf({ mode: enumOf(["a", "b", "c"]), name: { type: "string" } }),
      Cat: withRefEnum.Cat,
    };
    const namePath = `${PET_PATH}/name`;

    const output = await generate(schemas, {
      irCallbacks: true,
      transform: (_schema, meta) => (meta.path === namePath ? "Lowercase<string>" : undefined),
    });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmits(output);
  });

  it("openapiTS keeps the base's members where legacy postTransform returns its node", async () => {
    // Only the base's node goes through TypeScript and back; the place keeps its own IR.
    const output = await generate(withInlineEnum, {
      postTransform: (node, meta) => (meta.path === PET_MODE_PATH ? node : undefined),
    });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmits(output);
  });
});

describe("--enum values next to a base a legacy callback hands back", () => {
  const identityAt =
    (path: string) =>
    (node: ts.TypeNode, meta: { path?: string }): ts.TypeNode | undefined =>
      meta.path === path ? node : undefined;

  it("openapiTS keeps the base's members where the base has string literals", async () => {
    const schemas = {
      Pet: objectOf({ mode: enumOf(["a", "b", "c"]), tag: { const: "x" } }),
      Cat: cat({ mode: { const: "a" } }),
    };

    const output = await generate(schemas, { postTransform: identityAt(PET_PATH) });

    expect(output).toContain("mode?: PetMode.a;");
  });

  it("openapiTS keeps the members where legacy transformProperty returns its node", async () => {
    const info = objectOf({ mode: enumOf(["a", "b", "c"]), tag: { const: "x" } });
    const schemas = {
      Pet: objectOf({ info }),
      Cat: cat({ info: objectOf({ mode: { const: "a" } }) }),
    };

    const output = await generate(schemas, {
      transformProperty: (property, _schema, meta) =>
        meta.path === "#/components/schemas/Pet/info" ? property : undefined,
    });

    expect(output).toContain("mode?: PetInfoMode.a;");
  });

  it("openapiTS keeps the base's members where the base holds a parsed callback type", async () => {
    const source = "type T = Brand<string>;";
    const parsed = ts.createSourceFile("t.ts", source, ts.ScriptTarget.ES2022, true);
    const brand = (parsed.statements[0] as ts.TypeAliasDeclaration).type;
    const schemas = {
      Pet: objectOf({ mode: enumOf(["a", "b", "c"]), name: MARKED_NAME }),
      Cat: cat({ mode: { const: "a" } }),
    };

    const output = await generate(schemas, {
      transform: (schema) => (LITERALS_MARK in schema ? brand : undefined),
      postTransform: identityAt(PET_PATH),
    });

    expect(output).toContain("mode?: PetMode.a;");
  });

  it("openapiTS keeps a base's members where a middle base goes through TypeScript", async () => {
    const schemas = {
      Pet: objectOf({ mode: enumOf(["a", "b", "c"]) }),
      Cat: cat({ mode: enumOf(["a", "b"]) }),
      Kitten: { allOf: [ref("Cat"), objectOf({ mode: { const: "a" } })] },
    };

    const output = await generate(schemas, {
      postTransform: identityAt("#/components/schemas/Cat"),
    });

    expect(output).not.toContain('mode?: "a";');
    expect(typeErrorsOf(`${output}\n${admits("mode").replaceAll("Cat", "Kitten")}`)).toEqual([]);
  });
});

describe("--enum values next to a base a callback copies", () => {
  const schemas = {
    Pet: objectOf({ mode: enumOf(["a", "b", "c"]) }),
    Cat: cat({ mode: enumOf(["a", "b"]) }),
    Kitten: { allOf: [ref("Cat"), objectOf({ mode: { const: "a" } })] },
  };

  /** The value without the generator's own notes, as a callback that rebuilds a type has it. */
  function withoutNotes(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map(withoutNotes);
    }
    if (typeof value !== "object" || value === null) {
      return value;
    }
    const isNote = (key: string) => key === "enumValues";
    const entries = Object.entries(value).filter(([key]) => !isNote(key));
    return Object.fromEntries(entries.map(([key, child]) => [key, withoutNotes(child)]));
  }

  it("openapiTS keeps a base's members where a callback rebuilds a middle base alike", async () => {
    const output = await generate(schemas, {
      irCallbacks: true,
      postTransform: (type, meta) =>
        meta.path === "#/components/schemas/Cat" ? (withoutNotes(type) as typeof type) : undefined,
    });

    expect(output).not.toContain('mode?: "a";');
  });

  it("openapiTS compares a callback's result with a type that holds a parsed node", async () => {
    const source = "type T = Brand<string>;";
    const parsed = ts.createSourceFile("t.ts", source, ts.ScriptTarget.ES2022, true);
    const brand = (parsed.statements[0] as ts.TypeAliasDeclaration).type;
    const name = { type: "string", [LITERALS_MARK]: true };
    const marked = {
      Pet: objectOf({ mode: enumOf(["a", "b", "c"]), name }),
      Cat: cat({ mode: { const: "a" } }),
    };
    const { factory } = ts;
    const literalOf = (value: string) => {
      const text = factory.createStringLiteral(value);
      return factory.createLiteralTypeNode(text);
    };
    const literals = factory.createUnionTypeNode(["a", "b", "c"].map(literalOf));
    const optional = factory.createToken(ts.SyntaxKind.QuestionToken);
    const replaced = factory.createTypeLiteralNode([
      factory.createPropertySignature(undefined, "mode", optional, literals),
    ]);

    const output = await generate(marked, {
      transform: (schema) => (LITERALS_MARK in schema ? brand : undefined),
      postTransform: (_node, meta) => (meta.path === PET_PATH ? replaced : undefined),
    });

    expect(output).toContain('mode?: "a";');
  });
});

describe("--enum values next to a base --exclude-deprecated leaves out", () => {
  const legacy = { ...enumOf(["a", "b"]), deprecated: true };
  const pet = objectOf({ name: { type: "string" }, legacy });

  it("openapiTS types a const as its literal where the base's property is dropped", async () => {
    const output = await generate(
      { Pet: pet, Cat: cat({ legacy: { const: "b" } }) },
      {
        excludeDeprecated: true,
      },
    );

    expect(output).toContain('legacy?: "b";');
    expect(output).not.toContain("PetLegacy.b");
    expectAdmits(output, "legacy");
  });

  it("openapiTS types an enum by its own enum where the base's property is dropped", async () => {
    const output = await generate(
      { Pet: pet, Cat: cat({ legacy: enumOf(["b"]) }) },
      {
        excludeDeprecated: true,
      },
    );

    expect(output).toContain("legacy?: CatLegacy;");
    expectAdmits(output, "legacy");
  });

  it("openapiTS keeps a const literal where the base's property is a deprecated $ref", async () => {
    const schemas = {
      Legacy: { ...enumOf(["a", "b"]), deprecated: true },
      Pet: objectOf({ legacy: ref("Legacy") }),
      Cat: cat({ legacy: { const: "b" } }),
    };

    const output = await generate(schemas, { excludeDeprecated: true });

    expect(output).not.toContain("Legacy.b");
    expectAdmits(output, "legacy");
  });

  it("openapiTS keeps the base's members without --exclude-deprecated", async () => {
    const output = await generate({ Pet: pet, Cat: cat({ legacy: { const: "b" } }) }, {});

    expect(output).toContain("legacy?: PetLegacy.b;");
    expectAdmits(output, "legacy");
  });
});

describe("--enum values next to a part with both allOf and a value list", () => {
  const mode = enumOf(["a", "b", "c"]);

  it("openapiTS reads such a part by its own values, as the printer types it", async () => {
    const schemas = {
      Mode: mode,
      Cat: {
        ...objectOf({ mode: { const: "a" } }),
        allOf: [objectOf({ mode: { allOf: [ref("Mode")], enum: ["a", "b"] } })],
      },
    };

    const output = await generate(schemas, {});

    expect(output).toContain("mode?: CatMode.a;");
    expect(output).not.toContain(" Mode.a");
    expectAdmits(output);
  });

  it("openapiTS types a const next to such a part by that part's own enum", async () => {
    const schemas = {
      Mode: mode,
      Cat: {
        ...objectOf({ mode: { allOf: [ref("Mode")], const: "a" } }),
        allOf: [objectOf({ mode: { enum: ["a", "b"] } })],
      },
    };

    const output = await generate(schemas, {});

    expect(output).toContain("mode?: CatMode.a;");
    expectAdmits(output);
  });

  it("openapiTS keeps reading a part's allOf where it has no value list", async () => {
    const schemas = {
      Mode: mode,
      Pet: objectOf({ mode: { allOf: [ref("Mode")], description: "x" } }),
      Cat: cat({ mode: { const: "a" } }),
    };

    const output = await generate(schemas, {});

    expect(output).toContain("mode?: Mode.a;");
    expectAdmits(output);
  });
});
