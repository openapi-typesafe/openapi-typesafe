import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * `WithRequired` names only properties that the type of the `allOf` base has:
 * `--exclude-deprecated` leaves deprecated ones out, so the output did not compile.
 */

const BASE_REF = { $ref: "#/components/schemas/Base" };
const LEGACY = { type: "string", deprecated: true };

async function generate(schemas: Record<string, unknown>, options: OpenAPITSOptions = {}): Promise<string> {
  const info = { title: "t", version: "1" };
  const document = { openapi: "3.0.3", info, paths: {}, components: { schemas } } as OpenAPI3;
  const output = astToString(await openapiTS(document, { silent: true, excludeDeprecated: true, ...options }));
  expect(typeErrorsOf(output)).toEqual([]);
  return output;
}

function baseWith(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: "object", properties: { id: { type: "string" }, ...properties } };
}

describe("--exclude-deprecated with required properties of an allOf base", () => {
  it("openapiTS requires only the properties that the base keeps", async () => {
    const child = { allOf: [BASE_REF], required: ["id", "legacyId"] };

    const output = await generate({ Base: baseWith({ legacyId: LEGACY }), Child: child });

    expect(output).toContain('Child: WithRequired<components["schemas"]["Base"], "id">;');
  });

  it("openapiTS writes the base alone when no required property is left", async () => {
    const child = { allOf: [BASE_REF], required: ["legacyId"] };

    const output = await generate({ Base: baseWith({ legacyId: LEGACY }), Child: child });

    expect(output).toContain('Child: components["schemas"]["Base"];');
    expect(output).not.toContain("WithRequired");
  });

  it("openapiTS leaves out a property whose $ref target is deprecated", async () => {
    const base = baseWith({ legacyId: { $ref: "#/components/schemas/Legacy" } });
    const child = { allOf: [BASE_REF], required: ["id", "legacyId"] };

    const output = await generate({ Legacy: LEGACY, Base: base, Child: child });

    expect(output).toContain('WithRequired<components["schemas"]["Base"], "id">');
  });

  it("openapiTS with the fix allof-required leaves out the keys of a required-only member", async () => {
    const child = { allOf: [BASE_REF, { required: ["id", "legacyId"] }] };

    const output = await generate({ Base: baseWith({ legacyId: LEGACY }), Child: child }, { fix: ["allof-required"] });

    expect(output).toContain('WithRequired<components["schemas"]["Base"], "id">');
  });

  it("openapiTS with the fix discriminator-member-required leaves out a deprecated key", async () => {
    const base = {
      ...baseWith({ kind: { type: "string" }, legacyId: LEGACY }),
      discriminator: { propertyName: "kind", mapping: { child: "#/components/schemas/Child" } },
    };
    const child = { allOf: [BASE_REF], required: ["id", "legacyId"] };
    const grandchild = { allOf: [{ $ref: "#/components/schemas/Child" }], required: ["id", "legacyId"] };

    const output = await generate(
      { Base: base, Child: { ...child, ...baseWith({ legacyId: LEGACY }) }, Grandchild: grandchild },
      { fix: ["discriminator-member-required"] },
    );

    expect(output).not.toContain('"legacyId"');
  });

  it("openapiTS without --exclude-deprecated keeps the deprecated key", async () => {
    const child = { allOf: [BASE_REF], required: ["id", "legacyId"] };

    const output = await generate({ Base: baseWith({ legacyId: LEGACY }), Child: child }, { excludeDeprecated: false });

    expect(output).toContain('WithRequired<components["schemas"]["Base"], "id" | "legacyId">');
  });

  it("openapiTS requires no key that only an object's prototype has", async () => {
    const child = { allOf: [BASE_REF], required: ["id", "toString"] };

    const output = await generate({ Base: baseWith({}), Child: child });

    expect(output).toContain('WithRequired<components["schemas"]["Base"], "id">');
  });
});
