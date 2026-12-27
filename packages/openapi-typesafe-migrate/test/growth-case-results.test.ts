import { describe, expect, it } from "vitest";
import { GROWTH_CASES } from "./support/growth-cases.js";

/**
 * The growth cases give the right result at their base size, so work-growth.test.ts counts the
 * work of a reader that does its job. These run in the default run; the counts have their own.
 */
/**
 * A stop for a hung base-size run only: the slowest takes 1 to 3 s at a load of 50 on ten cores
 * and 15 s at a load of 300, past vitest's default of 5 s (2026-12-05).
 */
const BASE_SIZE_TIMEOUT_MS = 60_000;

describe("the growth cases at their base size", () => {
  it.each([
    "assignments after a missing -include in a quiet project",
    "assignments before a generator command",
    "assignments to one variable",
    "reads of one variable after each of its assignments",
    "lines without comments",
    "includes after an eval call",
    "includes of 200 lines each",
    "many small included files, placed",
    "generator commands between includes, placed",
    "a chain of includes by a variable",
    "a script whose every line runs the generator",
    "uses of a flag variable after each of its sets",
    "sets inside many functions",
    "files of a wildcard include whose order depends on the locale",
    "files of a wildcard include with long names",
    "sources of one file in one script",
    "scripts that each source one file",
    "a sourced file of many sets",
    "sources of one large file in one script",
    "a GitLab job of many items",
    "GitLab jobs that run one default before_script",
    "GitHub steps that each write $GITHUB_ENV",
  ])(
    "the case of %s gives the right result at its base size",
    async (name) => {
      const found = GROWTH_CASES[name];

      expect(await found?.run(found.base)).toBe(0);
    },
    BASE_SIZE_TIMEOUT_MS,
  );

  it.each([
    ["quoted sh -c lines of a Makefile", 1],
    ["quoted sh -c lines of a justfile", 1],
    ["lines with a glued name and a quoted sh -c line", 2],
    ["words after unmatched parentheses on one line", 1],
  ])(
    "the case of %s gives %d steps for each line",
    async (name, perLine) => {
      const found = GROWTH_CASES[name];

      expect(await found?.run(found.base)).toBe((found?.base ?? 0) * perLine);
    },
    BASE_SIZE_TIMEOUT_MS,
  );

  it("the case of one wildcard group reads the group in any order", {
    timeout: BASE_SIZE_TIMEOUT_MS,
  }, async () => {
    const found = GROWTH_CASES["files of one wildcard group that read one name"];

    expect(await found?.run(found.base)).toBe(true);
  });
});
