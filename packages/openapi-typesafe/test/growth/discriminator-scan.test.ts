import { describe, expect, it } from "vitest";
import { findDiscriminators } from "../../src/api/discriminator-scan.js";
import { FIX, type OutputFix } from "../../src/domain/output-fixes.js";
import type { OpenAPI3 } from "../../src/types.js";
import { RecordingLogger } from "../fakes/cli-dependencies.js";
import { countingReads, growthRatio, LINEAR_GROWTH_LIMIT } from "./counting-reads.js";

const SCHEMAS = "#/components/schemas/";

/**
 * `size` children that `allOf` the owner `Pet`, which `allOf`s the owner `Animal` of another
 * property; both mappings name every child, so with `discriminator-values` each child gets a
 * value of both properties.
 */
function inheritedOwnersDocument(size: number): OpenAPI3 {
  const names = Array.from({ length: size }, (_, index) => `Child${index}`);
  const owner = (propertyName: string) => ({
    type: "object",
    properties: { [propertyName]: { type: "string" } },
    discriminator: {
      propertyName,
      mapping: Object.fromEntries(
        names.map((name) => [`${propertyName}${name}`, `${SCHEMAS}${name}`]),
      ),
    },
  });
  const child = () => ({ allOf: [{ $ref: `${SCHEMAS}Pet` }] });
  return {
    openapi: "3.1.0",
    info: { title: "Growth", version: "1" },
    components: {
      schemas: {
        Pet: { ...owner("kind"), allOf: [{ $ref: `${SCHEMAS}Animal` }] },
        Animal: owner("family"),
        ...Object.fromEntries(names.map((name) => [name, child()])),
      },
    },
  } as OpenAPI3;
}

function scanReadsAt(fixes: ReadonlySet<OutputFix>) {
  return (size: number) => {
    const document = countingReads(inheritedOwnersDocument(size), { isWritable: true });
    const logger = new RecordingLogger();

    const scan = findDiscriminators(document.value, { silent: false, logger, fixes });

    expect(scan.refsHandled).toHaveLength(size);
    return document.reads();
  };
}

describe("findDiscriminators growth", () => {
  it.each([
    ["default fixes", new Set<OutputFix>()],
    ["discriminator-values", new Set<OutputFix>([FIX.DISCRIMINATOR_VALUES])],
  ])("findDiscriminators with many mapped allOf children and %s reads linearly", (_, fixes) => {
    const ratio = growthRatio(scanReadsAt(fixes));

    expect(ratio).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("findDiscriminators lists handled schemas once each, in the order they were handled", () => {
    const logger = new RecordingLogger();

    const scan = findDiscriminators(inheritedOwnersDocument(3), {
      silent: false,
      logger,
      fixes: new Set([FIX.DISCRIMINATOR_VALUES]),
    });

    expect(scan.refsHandled).toEqual([`${SCHEMAS}Child0`, `${SCHEMAS}Child1`, `${SCHEMAS}Child2`]);
  });
});
