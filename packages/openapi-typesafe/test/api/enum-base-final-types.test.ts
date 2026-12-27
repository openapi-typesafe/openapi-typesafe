import ts from "typescript";
import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import type { GeneratorOptions, OpenAPITSIrOptions, OpenAPITSOptions } from "../../src/index.js";
import { astToString } from "../../src/index.js";
import { RecordingDeprecations } from "../fakes/recording-deprecations.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * `--enum` members a place takes from a base are settled against the final types, after every
 * callback ran: they stay where the base still prints its enum (a wrapper, `| null`), the values
 * become literals where it prints none, and both forms are kept where the read cannot tell. A
 * `null` the base left out comes back where the final base admits it (ADR-021).
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const SCHEMAS = "#/components/schemas";
const PET = `${SCHEMAS}/Pet`;
const NULL_KEYWORD = { kind: "keyword", keyword: "null" } as const;
const NUMBER_KEYWORD = { kind: "keyword", keyword: "number" } as const;

/** `type | null`. */
function nullableOf<Type>(type: Type) {
  return { kind: "union", types: [type, NULL_KEYWORD] } as const;
}

function documentWith(own: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const schemas = {
    PetMode: { type: "string", enum: ["a", "b", "c"] },
    Pet: { type: "object", properties: { mode: ref("PetMode"), name: { type: "string" } } },
    Cat: { allOf: [ref("Pet"), { type: "object", properties: own }] },
    ...extra,
  };
  const info = { title: "t", version: "1" };
  return { openapi: "3.1.0", info, paths: {}, components: { schemas } };
}

async function generate(
  document: Record<string, unknown>,
  options: OpenAPITSOptions | OpenAPITSIrOptions,
): Promise<string> {
  const runOptions = { silent: true, enum: true, ...options } as GeneratorOptions;
  // Legacy callbacks report their deprecation here, not on the test process.
  const deprecations = new RecordingDeprecations();
  const ports = { ...(await defaultGeneratorPorts(runOptions)), deprecations };
  const { schema, ctx } = await createDocumentRun(document as never, runOptions, ports);
  return astToString(transformSchema(schema, ctx));
}

/** Lines that fail to compile where `Cat.mode` misses the value "a". */
function expectAdmitsA(output: string, schema = "Cat"): void {
  const check = [
    `type Mode = Exclude<NonNullable<components["schemas"]["${schema}"]>["mode"], undefined>;`,
    `type TextOf<Value> = Value extends \`\${infer Text}\` ? Text : never;`,
    'const admitted: "a" extends TextOf<Mode> ? true : false = true;',
  ].join("\n");
  expect(typeErrorsOf(`${output}\n${check}`)).toEqual([]);
}

const CONST_A = { mode: { const: "a" } };

/** Whether a path is a schema of `components` itself, not a place in one. */
function isComponent(path: string | undefined): boolean {
  return path?.split("/").length === 4;
}

/** A `transformProperty` that prints `Pet.mode` as `text`. */
function petModeAs(text: string): OpenAPITSIrOptions {
  return {
    irCallbacks: true,
    transformProperty: (property, _schema, meta) =>
      meta.path === `${PET}/mode` ? { ...property, type: { kind: "raw", text } } : undefined,
  };
}
const NULLABLE_A = { mode: { type: ["string", "null"], enum: ["a", null] } };

describe("--enum base members settled against the final types", () => {
  it("openapiTS keeps the members where postTransform wraps the base", async () => {
    const output = await generate(documentWith(CONST_A), {
      irCallbacks: true,
      postTransform: (type, meta) =>
        meta.path === PET ? { kind: "reference", name: "Readonly", typeArguments: [type] } : type,
    });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmitsA(output);
  });

  it("openapiTS keeps the members where postTransform adds null to every schema", async () => {
    const output = await generate(documentWith(CONST_A), {
      irCallbacks: true,
      postTransform: (type, meta) => (isComponent(meta.path) ? nullableOf(type) : type),
    });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmitsA(output);
  });

  it("openapiTS keeps both forms where the base is text that names other types", async () => {
    const text = "Readonly<{ mode?: PetMode; name?: string }>";
    const output = await generate(documentWith(CONST_A), {
      irCallbacks: true,
      transform: (_schema, meta) => (meta.path === PET ? text : undefined),
    });

    expect(output).toContain('mode?: PetMode.a | "a";');
    expectAdmitsA(output);
  });

  it("openapiTS keeps the members where the base's text names only the enum", async () => {
    const output = await generate(documentWith(CONST_A), petModeAs("/* kept */ PetMode"));

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmitsA(output);
  });

  it("openapiTS keeps the members of a place under a oneOf variant", async () => {
    const variants = [{ type: "object", properties: CONST_A }, { type: "object" }];
    const document = documentWith({});
    const cat = { allOf: [ref("Pet"), { oneOf: variants }] };
    const schemas = { ...(document.components.schemas as object), Cat: cat };
    const output = await generate(
      { ...document, components: { schemas } },
      {
        irCallbacks: true,
        transformProperty: (property, _schema, meta) =>
          meta.path === `${PET}/name` ? { ...property, type: NUMBER_KEYWORD } : undefined,
      },
    );

    expect(output).toContain("mode?: PetMode.a;");
  });
});

describe("--enum base null next to the final types", () => {
  it("openapiTS keeps the place's null where a callback makes the base nullable", async () => {
    const output = await generate(documentWith(NULLABLE_A), {
      irCallbacks: true,
      postTransform: (type, meta) =>
        meta.path === `${SCHEMAS}/PetMode` ? { kind: "union", types: [type, NULL_KEYWORD] } : type,
    });

    expect(output).toContain("mode?: PetMode.a | null;");
  });

  it("openapiTS keeps the place's null next to literals the final base prints", async () => {
    const output = await generate(documentWith(NULLABLE_A), petModeAs('"a" | "b"'));

    expect(output).toContain('mode?: "a" | null;');
  });

  it("openapiTS keeps the place's null next to both forms where the base cannot be read", async () => {
    const output = await generate(documentWith(NULLABLE_A), petModeAs("Other"));

    expect(output).toContain('mode?: (PetMode.a | "a") | null;');
  });
});

describe("--enum base members with legacy callbacks that hand back their node", () => {
  it("openapiTS keeps the narrowed members where postTransform returns its node", async () => {
    const output = await generate(documentWith(CONST_A), {
      postTransform: (node: ts.TypeNode) => node,
    } as OpenAPITSOptions);

    expect(output).toContain("mode?: PetMode.a;");
  });

  it("openapiTS keeps the narrowed members where transformProperty returns its node", async () => {
    const output = await generate(documentWith(CONST_A), {
      transformProperty: (property: ts.PropertySignature) => property,
    } as OpenAPITSOptions);

    expect(output).toContain("mode?: PetMode.a;");
  });

  it("openapiTS keeps the members where postTransform rebuilds the enum reference", async () => {
    const output = await generate(documentWith(CONST_A), {
      postTransform: (node: ts.TypeNode, meta: { path?: string }) =>
        meta.path === `${SCHEMAS}/PetMode` ? ts.factory.createTypeReferenceNode("PetMode") : node,
    } as OpenAPITSOptions);

    expect(output).toContain("mode?: PetMode.a;");
  });
});
