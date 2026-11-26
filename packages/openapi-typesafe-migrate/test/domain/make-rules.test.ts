import { describe, expect, it } from "vitest";
import { ruleTargetName, targetMatches } from "../../src/domain/make-rules.js";

describe("ruleTargetName", () => {
  it.each([
    ["a\\%b1", "a%b1"],
    ["gen", "gen"],
    ["%.ts", "%.ts"],
  ])("ruleTargetName reads %s as %s", (written, name) => {
    expect(ruleTargetName(written)).toBe(name);
  });
});

describe("targetMatches", () => {
  it.each([
    ["gen", "gen", "always"],
    ["gen", "lint", "never"],
    ["%.ts", "api.ts", "always"],
    ["%.ts", ".ts", "never"],
    ["%.ts", "api.js", "never"],
    ["a%a", "a", "never"],
    ["a%a", "aa", "never"],
    ["a%a", "aba", "always"],
    ["gen%", "gen", "never"],
    ["gen%", "genx", "always"],
    ["a\\%b%", "a%b1", "always"],
    ["a\\%b%", "ab1", "never"],
    ["b\\\\%c", "b\\xc", "always"],
    ["b\\\\%c", "b\\c", "never"],
    ["q\\%", "q%", "always"],
    ["r%s\\%", "rxs\\%", "always"],
    ["r%s\\%", "rxs%", "never"],
    ["$(TARGETS)", "gen", "maybe"],
    ["gen", "$(TARGET)", "maybe"],
    // GNU make 4.3 and 4.4.1 give `a%b%c: X = 1` to `a1b%c` and not to `a1b2c`, and need one
    // character or more for the `%`; a backslash quotes a `%` before the pattern one.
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
