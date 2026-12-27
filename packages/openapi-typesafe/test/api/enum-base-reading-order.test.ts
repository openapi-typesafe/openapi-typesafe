import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type GeneratorOptions, type OpenAPI3 } from "../../src/index.js";
import { RecordingLogger } from "../fakes/cli-dependencies.js";

/**
 * How the `--enum` bases of a place are read: in the order TypeScript intersects the parts (a
 * schema's `$ref` items, then its own keywords, then its inline items), each list read once per
 * run and shared between places, but never a list a cycle cut short, and a decision shared only
 * for the same values.
 */

const CODE = "(ENUM_VALUES_NOT_INHERITED)";
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const enumOf = (values: readonly string[]) => ({ type: "string", enum: values });
const objectOf = (properties: Record<string, unknown>) => ({ type: "object", properties });
const constMode = (value: string) => objectOf({ mode: { const: value } });

async function run(schemas: Record<string, unknown>, version = "3.1.0") {
  const document = { openapi: version, info: { title: "t", version: "1" }, paths: {} };
  const options: GeneratorOptions = { enum: true };
  const logger = new RecordingLogger();
  const ports = await defaultGeneratorPorts(options, logger);
  const full = { ...document, components: { schemas } } as unknown as OpenAPI3;
  const { schema, ctx } = await createDocumentRun(full, options, ports);
  const output = astToString(transformSchema(schema, ctx));
  return { output, warnings: logger.messages("warn").filter((line) => line.endsWith(CODE)) };
}

/** The type of `mode` in the schema `name`, as printed. */
function modeOf(output: string, name: string): string | undefined {
  const start = output.indexOf(`        ${name}: `);
  return /mode\?: ([^;]+);/.exec(output.slice(start))?.[1];
}

describe("--enum bases read in intersection order", () => {
  it("openapiTS reads a base's own keywords before its inline allOf items", async () => {
    const item = objectOf({ mode: enumOf(["a", "b", "c"]) });
    const pet = { ...objectOf({ mode: enumOf(["a", "b"]) }), allOf: [item] };
    const schemas = { Pet: pet, Cat: { allOf: [ref("Pet"), constMode("c")] } };

    const { output, warnings } = await run(schemas);

    expect(modeOf(output, "Cat")).toBe('"c"');
    expect(warnings).toHaveLength(1);
  });

  it("openapiTS reads a base's own keywords before its inline items' $ref items", async () => {
    const inline = { allOf: [ref("Z")], ...objectOf({ name: { type: "string" } }) };
    const schemas = {
      ZMode: enumOf(["a", "b", "c"]),
      Z: objectOf({ mode: ref("ZMode") }),
      Pet: { ...objectOf({ mode: enumOf(["a", "b"]) }), allOf: [inline] },
      Cat: { allOf: [ref("Pet"), constMode("c")] },
    };

    const { output, warnings } = await run(schemas);

    expect(modeOf(output, "Cat")).toBe('"c"');
    expect(warnings).toHaveLength(1);
  });
});

describe("--enum bases shared between places", () => {
  it("openapiTS reads all of a base that a cycle cut short at an earlier place", async () => {
    const schemas = {
      PetMode: enumOf(["a", "b"]),
      Pet: objectOf({ mode: ref("PetMode") }),
      X: { allOf: [ref("Y"), constMode("a")] },
      Y: { allOf: [ref("X"), ref("Pet")] },
      W: { allOf: [ref("X"), constMode("a")] },
    };

    const { output } = await run(schemas);

    expect(modeOf(output, "W")).toBe("PetMode.a");
  });

  it("openapiTS decides each set of values on its own where places share a base", async () => {
    const schemas = {
      PetMode: enumOf(["a", "b"]),
      ZMode: enumOf(["z", "y"]),
      // One list of two parts: Pet decides "a" and leaves "z" to Base's own keywords.
      Pet: objectOf({ mode: { oneOf: [ref("PetMode"), { const: "z" }] } }),
      Base: { ...objectOf({ mode: ref("ZMode") }), allOf: [ref("Pet")] },
      // A base below a base with a `mode` of its own: Base's list is one shared part of the
      // place's list, decided once for each set of values.
      Mid: { ...objectOf({ mode: { type: "string" } }), allOf: [ref("Base")] },
      Cat: { allOf: [ref("Mid"), constMode("a")] },
      Dog: { allOf: [ref("Mid"), constMode("z")] },
      Eel: { allOf: [ref("Mid"), constMode("a")] },
    };

    const { output } = await run(schemas);

    expect(modeOf(output, "Cat")).toBe("PetMode.a");
    expect(modeOf(output, "Dog")).toBe("ZMode.z");
    expect(modeOf(output, "Eel")).toBe("PetMode.a");
  });
});

describe("--enum null of a base typed by its values", () => {
  it("openapiTS names the null where a 3.0 nullable allOf with an enum prints none", async () => {
    const pet = objectOf({ mode: { allOf: [ref("M")], enum: ["a", "b"], nullable: true } });
    const own = objectOf({ mode: { type: "string", nullable: true, enum: ["a", null] } });
    const schemas = { M: enumOf(["a", "b"]), Pet: pet, Cat: { allOf: [ref("Pet"), own] } };

    const { output, warnings } = await run(schemas, "3.0.3");

    expect(modeOf(output, "Pet")).toBe("PetMode");
    expect(modeOf(output, "Cat")).toBe("PetMode.a | null");
    expect(warnings).toHaveLength(1);
  });
});
