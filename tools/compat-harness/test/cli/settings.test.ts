import { describe, expect, it } from "vitest";
import { parseSettings } from "../../src/cli/settings.ts";

describe("parseSettings", () => {
  it("parseSettings with --exact turns the exact comparison on", () => {
    const settings = parseSettings(["compare", "--golden", "a", "--candidate", "b", "--exact"]);

    expect(settings.isExactComparison).toBe(true);
  });

  it("parseSettings without --exact applies the intentional differences", () => {
    expect(parseSettings(["report"]).isExactComparison).toBe(false);
  });
});
