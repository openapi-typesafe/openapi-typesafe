import { describe, expect, it } from "vitest";
import { findDiscriminatorValueConflicts } from "../../src/domain/openapi/discriminator-conflicts.js";
import { countingReads, growthRatio, LINEAR_GROWTH_LIMIT } from "./counting-reads.js";

/** One owner whose `mapping` and `oneOf` name `size` members, each with a conflicting value. */
function mappedOwnerDocument(size: number): Record<string, unknown> {
  const names = Array.from({ length: size }, (_, index) => `Member${index}`);
  const member = { type: "object", properties: { kind: { type: "string", enum: ["other"] } } };
  return {
    components: {
      schemas: {
        Owner: {
          discriminator: {
            propertyName: "kind",
            mapping: Object.fromEntries(
              names.map((name) => [name, `#/components/schemas/${name}`]),
            ),
          },
          oneOf: names.map((name) => ({ $ref: `#/components/schemas/${name}` })),
        },
        ...Object.fromEntries(names.map((name) => [name, member])),
      },
    },
  };
}

describe("findDiscriminatorValueConflicts growth", () => {
  it("findDiscriminatorValueConflicts with many mapped members reads the mapping linearly", () => {
    const readsAt = (size: number) => {
      const document = countingReads(mappedOwnerDocument(size));
      expect(findDiscriminatorValueConflicts(document.value)).toHaveLength(size);
      return document.reads();
    };

    const ratio = growthRatio(readsAt);

    expect(ratio).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });
});
