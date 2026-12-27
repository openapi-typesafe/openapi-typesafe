import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type GeneratorOptions, type OpenAPI3 } from "../../src/index.js";
import { RecordingLogger } from "../fakes/cli-dependencies.js";

/**
 * `null` at a place next to an `allOf` base that prints `| null` around its composition: an
 * OpenAPI 3.0 `nullable: true` next to an `allOf`, `oneOf` or `anyOf` of the base's enum. The
 * reader admits `null` there as the printer prints it (`isCompositionNullable`), so the place
 * keeps its `null` and nothing warns.
 */

const CODE = "(ENUM_VALUES_NOT_INHERITED)";
const M_REF = { $ref: "#/components/schemas/M" };
const NULLABLE_A = { type: "string", enum: ["a", null], nullable: true };

function documentWith(pet: Record<string, unknown>, own: Record<string, unknown>): OpenAPI3 {
  const schemas = {
    M: { type: "string", enum: ["a", "b"] },
    Pet: { type: "object", properties: pet },
    Cat: {
      allOf: [{ $ref: "#/components/schemas/Pet" }, { type: "object", properties: own }],
    },
  };
  const info = { title: "t", version: "1" };
  return { openapi: "3.0.3", info, paths: {}, components: { schemas } } as unknown as OpenAPI3;
}

async function run(document: OpenAPI3, options: GeneratorOptions = { enum: true }) {
  const logger = new RecordingLogger();
  const ports = await defaultGeneratorPorts(options, logger);
  const { schema, ctx } = await createDocumentRun(document, options, ports);
  const output = astToString(transformSchema(schema, ctx));
  return { output, warnings: logger.messages("warn").filter((line) => line.endsWith(CODE)) };
}

describe("--enum null next to a nullable allOf base", () => {
  for (const keyword of ["allOf", "oneOf", "anyOf"]) {
    it(`openapiTS warns of no null where a nullable ${keyword} of the enum admits it`, async () => {
      const pet = { mode: { [keyword]: [M_REF], nullable: true } };

      const { output, warnings } = await run(documentWith(pet, { mode: NULLABLE_A }));

      expect(output).toContain("mode?: M.a | null;");
      expect(warnings).toEqual([]);
    });
  }

  it("openapiTS warns of no null where the nullable wrapper is two allOf levels up", async () => {
    const pet = { mode: { allOf: [{ allOf: [M_REF] }], nullable: true } };

    const { output, warnings } = await run(documentWith(pet, { mode: NULLABLE_A }));

    expect(output).toContain("mode?: M.a | null;");
    expect(warnings).toEqual([]);
  });

  it("openapiTS names the null where 3.0 ignores the nullable next to a $ref", async () => {
    const pet = { mode: { ...M_REF, nullable: true } };

    const { output, warnings } = await run(documentWith(pet, { mode: NULLABLE_A }));

    expect(output).toContain("mode?: M.a | null;");
    expect(warnings).toHaveLength(1);
  });

  it("openapiTS names the null where the wrapper is not nullable", async () => {
    const pet = { mode: { allOf: [M_REF] } };

    const { output, warnings } = await run(documentWith(pet, { mode: NULLABLE_A }));

    expect(output).toContain("mode?: M.a | null;");
    expect(warnings).toHaveLength(1);
  });

  it("openapiTS names the null below a nullable object: its property is not", async () => {
    const pet = { box: { type: "object", nullable: true, properties: { mode: M_REF } } };
    const own = { box: { type: "object", properties: { mode: NULLABLE_A } } };

    const { output, warnings } = await run(documentWith(pet, own));

    expect(output).toContain("mode?: M.a | null;");
    expect(warnings).toHaveLength(1);
  });
});

describe("--enum values next to a deprecated $ref property", () => {
  it("openapiTS keeps the own values where --exclude-deprecated drops the base", async () => {
    const pet = { mode: { ...M_REF, deprecated: true } };
    const document = documentWith(pet, { mode: NULLABLE_A });

    const { output, warnings } = await run(document, { enum: true, excludeDeprecated: true });

    expect(output).toContain('mode?: "a" | null;');
    expect(warnings).toEqual([]);
  });
});
