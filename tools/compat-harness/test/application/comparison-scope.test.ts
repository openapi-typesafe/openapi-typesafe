import { describe, expect, it } from "vitest";
import { selectIntentionalDifferences } from "../../src/application/comparison-scope.ts";
import type { IntentionalDifference } from "../../src/domain/intentional-differences.ts";

const FIX: IntentionalDifference = {
  id: "fix",
  issues: ["owner/repo#1"],
  description: "x becomes y",
  golden: /^x$/gm,
  candidate: "y",
};

describe("selectIntentionalDifferences", () => {
  it("selectIntentionalDifferences for a comparison with openapi-typesafe returns the catalog", () => {
    expect(selectIntentionalDifferences(() => [FIX], false)).toEqual([FIX]);
  });

  it("selectIntentionalDifferences for an exact comparison returns none without the catalog", () => {
    let catalogCalls = 0;
    const catalog = () => {
      catalogCalls++;
      return [FIX];
    };

    expect(selectIntentionalDifferences(catalog, true)).toEqual([]);
    expect(catalogCalls).toBe(0);
  });
});
