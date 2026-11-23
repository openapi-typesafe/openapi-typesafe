import { describe, expect, it } from "vitest";
import { parseSettings } from "../../src/cli/settings.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";

describe("parseSettings", () => {
  it("parseSettings with --exact turns the exact comparison on", () => {
    const settings = parseSettings(["compare", "--golden", "a", "--candidate", "b", "--exact"]);

    expect(settings.isExactComparison).toBe(true);
  });

  it("parseSettings without --exact applies the intentional differences", () => {
    expect(parseSettings(["report"]).isExactComparison).toBe(false);
  });

  it("parseSettings reads the reference label of a generate run", () => {
    expect(parseSettings(["generate", "--reference", "fork-base"]).reference).toBe("fork-base");
  });

  it("parseSettings reads the golden generator of a remeasure run apart from --cli", () => {
    const settings = parseSettings(["remeasure", "--golden-cli", "g.js", "--cli", "c.js"]);

    expect([settings.goldenCli, settings.cli]).toEqual(["g.js", "c.js"]);
  });

  it("parseSettings without --reference has no reference label", () => {
    expect(parseSettings(["generate"]).reference).toBeUndefined();
  });

  it("parseSettings reads the comma-separated labels of a shard-weights run", () => {
    const settings = parseSettings(["shard-weights", "--labels", "fork-base, current-opt-in"]);

    expect(settings.labels).toEqual(["fork-base", "current-opt-in"]);
  });

  it.each(["", "fork-base,,current", "Fork-Base"])(
    "parseSettings with the labels %j throws SETTINGS_INVALID",
    (labels) => {
      expect(() => parseSettings(["shard-weights", "--labels", labels])).toThrow(
        expect.objectContaining({ code: HarnessErrorCode.SettingsInvalid }),
      );
    },
  );

  it("parseSettings with an empty reference throws SETTINGS_INVALID", () => {
    expect(() => parseSettings(["generate", "--reference", ""])).toThrow(
      expect.objectContaining({ code: HarnessErrorCode.SettingsInvalid }),
    );
  });
});
