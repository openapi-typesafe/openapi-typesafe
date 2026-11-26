import { describe, expect, it } from "vitest";
import { targetMatches } from "../../src/domain/make-rules.js";

describe("targetMatches", () => {
  it.each([
    ["gen", "gen", "always"],
    ["gen", "lint", "never"],
    ["%.ts", "api.ts", "always"],
    ["%.ts", ".ts", "always"],
    ["%.ts", "api.js", "never"],
    ["a%a", "a", "never"],
    ["a%a", "aa", "always"],
    ["$(TARGETS)", "gen", "maybe"],
    ["gen", "$(TARGET)", "maybe"],
    // GNU make 4.3 and 4.4.1 give `a%b%c: X = 1` to `a1b%c` and not to `a1b2c`.
    ["a%b%c", "a1b%c", "always"],
    ["a%b%c", "a1b2c", "never"],
  ])("targetMatches reads %s against %s as %s", (written, name, expected) => {
    expect(targetMatches(written, name)).toBe(expected);
  });

  it("targetMatches reads a pattern against a long name of its own characters", () => {
    const name = `${"%a".repeat(5000)}b`;

    expect(targetMatches("%a%a%a%a%a%c", name)).toBe("never");
    expect(targetMatches("%a%a%a%a%a%c", `${name}%a%a%a%a%a%c`)).toBe("always");
  });
});
