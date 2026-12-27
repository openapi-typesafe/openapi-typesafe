import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type GeneratorOptions } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * Where a base's `--enum` members are settled against the final types (after any callback that
 * replaced a type), each choice is read exactly where it is printed: in a record value, a nested
 * record, an array, a pattern or unevaluated property, an operation, next to a sibling property
 * that has the same key as the record value's (ADR-021).
 */

const SCHEMAS = "#/components/schemas";
const ref = (name: string) => ({ $ref: `${SCHEMAS}/${name}` });
const NARROWED = { allOf: [ref("Pet"), { properties: { mode: { const: "a" } } }] };
const JSON_BODY = (schema: unknown) => ({ content: { "application/json": { schema } } });

/** A callback that replaces an unrelated type, so that the settlement runs. */
const HARMLESS: GeneratorOptions = {
  silent: true,
  enum: true,
  irCallbacks: true,
  transform: (_schema, meta) => (meta.path === `${SCHEMAS}/Zzz` ? "number" : undefined),
} as GeneratorOptions;

async function generate(
  schemas: Record<string, unknown>,
  paths: Record<string, unknown> = {},
  fix: readonly string[] = [],
) {
  const base = {
    Zzz: { type: "string" },
    PetMode: { type: "string", enum: ["a", "b", "c"] },
    Pet: { type: "object", properties: { mode: ref("PetMode") } },
  };
  const info = { title: "t", version: "1" };
  const document = { openapi: "3.1.0", info, paths, components: { schemas: { ...base, ...schemas } } };
  const options = { ...HARMLESS, fix } as GeneratorOptions;
  const ports = await defaultGeneratorPorts(options);
  const { schema, ctx } = await createDocumentRun(document as never, options, ports);
  return astToString(transformSchema(schema, ctx));
}

/** Lines that fail to compile where the type at `access` admits no value "a" of `mode`. */
function expectAdmitsA(output: string, access: string): void {
  const check = [
    `type Mode = Exclude<NonNullable<${access}>["mode"], undefined>;`,
    `type TextOf<Value> = Value extends \`\${infer Text}\` ? Text : never;`,
    'const admitted: "a" extends TextOf<Mode> ? true : false = true;',
  ].join("\n");
  expect(typeErrorsOf(`${output}\n${check}`)).toEqual([]);
}

describe("--enum base members settled in records and arrays", () => {
  it("openapiTS keeps the members of a record value", async () => {
    const output = await generate({ Map: { type: "object", additionalProperties: NARROWED } });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmitsA(output, 'components["schemas"]["Map"][string]');
  });

  it("openapiTS keeps the members of a record value next to a property of the same key", async () => {
    const map = { type: "object", properties: { mode: { type: "string" } }, additionalProperties: NARROWED };
    const output = await generate({ Map: map });

    expect(output).toContain("mode?: PetMode.a;");
  });

  it("openapiTS keeps the members of a pattern property", async () => {
    const output = await generate({ Map: { type: "object", patternProperties: { "^x": NARROWED } } });

    expect(output).toContain("mode?: PetMode.a;");
  });

  it("openapiTS keeps the members of an unevaluated property", async () => {
    const map = { type: "object", unevaluatedProperties: NARROWED };
    const output = await generate({ Map: map }, {}, ["unevaluated-properties"]);

    expect(output).toContain("mode?: PetMode.a;");
  });

  it("openapiTS keeps the members of a record in an array", async () => {
    const items = { type: "object", additionalProperties: NARROWED };
    const output = await generate({ List: { type: "array", items } });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmitsA(output, 'components["schemas"]["List"][number][string]');
  });

  it("openapiTS keeps the members of a nested record", async () => {
    const inner = { type: "object", additionalProperties: NARROWED };
    const output = await generate({ Box: { type: "object", properties: { inner } } });

    expect(output).toContain("mode?: PetMode.a;");
    expectAdmitsA(output, 'NonNullable<components["schemas"]["Box"]["inner"]>[string]');
  });

  it("openapiTS keeps the members of a place in an operation's body", async () => {
    const paths = { "/pets": { post: { requestBody: JSON_BODY(NARROWED), responses: {} } } };
    const output = await generate({}, paths);

    expect(output).toContain("mode?: PetMode.a;");
  });
});

describe("--enum base members settled next to union variants", () => {
  it("openapiTS keeps each variant's members where a callback replaced another type", async () => {
    const kindOf = (value: string) => ({ properties: { kind: { type: "string", enum: [value] } } });
    const kind = { type: "string", enum: ["ip", "identity"] };
    const rule = { oneOf: [ref("Ip"), ref("Identity")], properties: { kind } };

    const output = await generate({ Ip: kindOf("ip"), Identity: kindOf("identity"), Rule: rule });

    expect(output).toContain("kind?: IpKind | IdentityKind;");
  });
});
