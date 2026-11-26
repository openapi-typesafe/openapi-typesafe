import { describe, expect, it } from "vitest";
import { findDiscriminators } from "../../src/api/discriminator-scan.js";
import { FIX } from "../../src/domain/output-fixes.js";
import type { OpenAPI3 } from "../../src/types.js";
import { RecordingLogger } from "../fakes/cli-dependencies.js";

const SCHEMAS = "#/components/schemas/";

function documentWith(schemas: Record<string, unknown>): OpenAPI3 {
  const info = { title: "Scan", version: "1" };
  return { openapi: "3.1.0", info, components: { schemas } } as OpenAPI3;
}

function scanned(document: OpenAPI3) {
  const logger = new RecordingLogger();
  return findDiscriminators(document, { silent: false, logger, fixes: new Set() });
}

describe("findDiscriminators mapping", () => {
  it("findDiscriminators matches an allOf child its mapping names with other escapes", () => {
    const owner = {
      type: "object",
      properties: { kind: { type: "string" } },
      discriminator: { propertyName: "kind", mapping: { hash: `${SCHEMAS}a#b` } },
    };
    const document = documentWith({ Pet: owner, "a#b": { allOf: [{ $ref: `${SCHEMAS}Pet` }] } });

    const scan = scanned(document);

    expect(scan.refsHandled).toEqual([`${SCHEMAS}a%23b`]);
    expect(JSON.stringify(document.components?.schemas?.["a#b"])).toContain('"enum":["hash"]');
  });

  it("findDiscriminators gives a schema of two oneOf owners the first owner's value", () => {
    const owner = (value: string) => ({
      discriminator: { propertyName: "kind", mapping: { [value]: `${SCHEMAS}Cat` } },
      oneOf: [{ $ref: `${SCHEMAS}Cat` }],
    });
    const cat = { type: "object", properties: { name: { type: "string" } } };
    const document = documentWith({ Pet: owner("cat"), Animal: owner("feline"), Cat: cat });

    const scan = scanned(document);

    expect(scan.refsHandled).toEqual([`${SCHEMAS}Cat`]);
    expect(JSON.stringify(document.components?.schemas?.Cat)).toContain('"enum":["cat"]');
  });

  it("findDiscriminators lists a schema that two allOf owners patch once", () => {
    const owner = (propertyName: string) => ({
      type: "object",
      properties: { [propertyName]: { type: "string" } },
      discriminator: { propertyName, mapping: { [`${propertyName}Cat`]: `${SCHEMAS}Cat` } },
    });
    const cat = { allOf: [{ $ref: `${SCHEMAS}Pet` }, { $ref: `${SCHEMAS}Animal` }] };
    const document = documentWith({ Pet: owner("kind"), Animal: owner("family"), Cat: cat });

    const scan = scanned(document);

    expect(scan.refsHandled).toEqual([`${SCHEMAS}Cat`]);
  });

  it("findDiscriminators keys an owner inside an array by its index", () => {
    const owner = { discriminator: { propertyName: "kind" }, oneOf: [{ $ref: `${SCHEMAS}Cat` }] };
    const document = documentWith({ Wrapper: { anyOf: [{ type: "string" }, owner] }, Cat: {} });

    const scan = scanned(document);

    expect(Object.keys(scan.objects)).toEqual([`${SCHEMAS}Wrapper/anyOf/1`]);
  });

  it("findDiscriminators lists handled schemas once each, in the order they were handled", () => {
    const names = ["Child0", "Child1", "Child2"];
    const owner = (propertyName: string) => ({
      type: "object",
      properties: { [propertyName]: { type: "string" } },
      discriminator: {
        propertyName,
        mapping: Object.fromEntries(names.map((name) => [propertyName + name, SCHEMAS + name])),
      },
    });
    const children = names.map((name) => [name, { allOf: [{ $ref: `${SCHEMAS}Pet` }] }]);
    const document = documentWith({
      Pet: { ...owner("kind"), allOf: [{ $ref: `${SCHEMAS}Animal` }] },
      Animal: owner("family"),
      ...Object.fromEntries(children),
    });
    const logger = new RecordingLogger();

    const scan = findDiscriminators(document, {
      silent: false,
      logger,
      fixes: new Set([FIX.DISCRIMINATOR_VALUES]),
    });

    expect(scan.refsHandled).toEqual(names.map((name) => SCHEMAS + name));
  });
});
