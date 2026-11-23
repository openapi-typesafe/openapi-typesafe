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
  it("selectIntentionalDifferences with openapi-typesafe as candidate returns the catalog", () => {
    expect(selectIntentionalDifferences(() => [FIX], false)).toEqual([FIX]);
  });

  it("selectIntentionalDifferences exact returns none without reading the catalog", () => {
    let catalogCalls = 0;
    const catalog = () => {
      catalogCalls++;
      return [FIX];
    };

    expect(selectIntentionalDifferences(catalog, true)).toEqual([]);
    expect(catalogCalls).toBe(0);
  });
});
