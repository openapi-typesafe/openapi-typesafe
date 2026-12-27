import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import openapiTS, { astToString } from "../../src/index.js";

/** A discriminator `mapping` that names its schemas (`cat: Cat`), as OpenAPI allows. */

const DOCUMENT = `
openapi: 3.0.3
info: { title: t, version: "1" }
paths: {}
components:
  schemas:
    Pet:
      oneOf:
        - $ref: "#/components/schemas/Cat"
        - $ref: "#/components/schemas/Dog"
      discriminator:
        propertyName: petType
        mapping: { cat: Cat, dog: "#/components/schemas/Dog" }
    Cat: { type: object, required: [petType], properties: { petType: { type: string } } }
    Dog: { type: object, required: [petType], properties: { petType: { type: string } } }
`;

const petType = { type: "object", required: ["petType"], properties: { petType: { type: "string" } } };

/** The same document as an object, for an object source and a file. */
function documentObject(): Record<string, unknown> {
  const pet = {
    oneOf: [{ $ref: "#/components/schemas/Cat" }, { $ref: "#/components/schemas/Dog" }],
    discriminator: {
      propertyName: "petType",
      mapping: { cat: "Cat", dog: "#/components/schemas/Dog" },
    },
  };
  const schemas = { Pet: pet, Cat: structuredClone(petType), Dog: structuredClone(petType) };
  return { openapi: "3.0.3", info: { title: "t", version: "1" }, paths: {}, components: { schemas } };
}

function expectMappedValues(output: string): void {
  expect(output).toMatch(/Cat: \{\n(?:.*\n){4}\s+petType: "cat";/);
  expect(output).toMatch(/Dog: \{\n(?:.*\n){4}\s+petType: "dog";/);
}

describe("mapping schema names", () => {
  it("openapiTS reads a mapping value that names a schema as that schema", async () => {
    const output = astToString(await openapiTS(DOCUMENT, { silent: true }));

    expectMappedValues(output);
  });

  it("openapiTS reads a mapping name of an object source as that schema", async () => {
    const output = astToString(await openapiTS(documentObject() as never, { silent: true }));

    expectMappedValues(output);
  });

  it("openapiTS reads a mapping name of a file as that schema", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "mapping-schema-names-"));
    const file = path.join(directory, "openapi.json");
    await writeFile(file, JSON.stringify(documentObject()));

    try {
      const output = astToString(await openapiTS(pathToFileURL(file), { silent: true }));

      expectMappedValues(output);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
