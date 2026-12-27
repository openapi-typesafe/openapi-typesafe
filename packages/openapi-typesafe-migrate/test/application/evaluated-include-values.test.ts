import { describe, expect, it } from "vitest";
import { planCalledMakefiles } from "../../src/application/called-makefiles.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

const plan = (project: Readonly<Record<string, string>>) =>
  planCalledMakefiles(Object.keys(project), new InMemoryProjectFiles(project));

const INCLUDE_D = `include ${use("D")}/a.mk`;
/** An include whose line has a reference, where the values are read: the text after is a new part. */
const EARLY_INCLUDE = ["E := mk", `include ${use("E")}/b.mk`];
const FILES = {
  "mk/a.mk": lines("X := 1"),
  "mk/b.mk": lines("Z := 1"),
  "other/a.mk": lines("Y := 1"),
};
/**
 * One eval call made each include line read the whole text again: 2,000 includes took 20
 * seconds. How the work grows is checked in work-growth.test.ts.
 */
const EVAL_CHAIN_LENGTH = 2000;
/** Large inputs take seconds when the whole suite runs with coverage on a busy machine. */
const LARGE_INPUT_TIMEOUT_MS = 60_000;

describe("planCalledMakefiles and the text that eval reads", () => {
  it.each([
    ["an eval call", ["D := mk", `$(eval D := ${use("O")})`, INCLUDE_D]],
    [
      "an eval call after an include",
      [...EARLY_INCLUDE, "D := mk", `$(eval D := ${use("O")})`, INCLUDE_D],
    ],
    [
      "a template that a later call reads",
      ["D := mk", "define T", "D := other", "endef", "$(eval $(T))", INCLUDE_D],
    ],
    [
      "a template set after the call",
      ["D := mk", "$(eval $(T))", ...EARLY_INCLUDE, "define T", "D := other", "endef", INCLUDE_D],
    ],
    [
      "a template that a call after an include reads",
      [...EARLY_INCLUDE, "D := mk", "define T", "D := other", "endef", "$(eval $(T))", INCLUDE_D],
    ],
    [
      "a template set after the call in one part",
      ["D := mk", "$(eval $(T))", "T = D := x", INCLUDE_D],
    ],
  ])(
    "planCalledMakefiles leaves an include unknown after %s that may set its variable",
    async (_, text) => {
      const called = await plan({ Makefile: lines(...text), ...FILES });

      expect([...called.unreadIncludes]).toEqual(["Makefile"]);
    },
  );

  // A call that is a plain line of its own runs where it is, as the line it holds.
  it.each([
    ["an eval line", ["D := mk", "$(eval D := other)", INCLUDE_D]],
    [
      "an eval line after an include",
      [...EARLY_INCLUDE, "D := mk", "$(eval D := other)", INCLUDE_D],
    ],
  ])("planCalledMakefiles reads an include after %s with the value it sets", async (_, text) => {
    const called = await plan({ Makefile: lines(...text), ...FILES });

    expect([...called.unreadIncludes]).toEqual([]);
    expect(called.readersOf("other/a.mk")).toEqual(["Makefile"]);
  });

  it("planCalledMakefiles reads an include after an eval call in a comment", async () => {
    const text = lines(...EARLY_INCLUDE, "# $(eval D := other)", "D := mk", INCLUDE_D);

    const called = await plan({ Makefile: text, ...FILES });

    expect([...called.unreadIncludes]).toEqual([]);
  });

  it("planCalledMakefiles reads an include whose variable no evaluated text sets", async () => {
    const called = await plan({
      Makefile: lines("D := mk", "$(eval E := other)", INCLUDE_D),
      ...FILES,
    });

    expect([...called.unreadIncludes]).toEqual([]);
    expect(called.readersOf("mk/a.mk")).toEqual(["Makefile"]);
  });

  it(
    "planCalledMakefiles reads every file of a long chain of includes after an eval call",
    async () => {
      const includes = Array.from({ length: EVAL_CHAIN_LENGTH }, (_, index) => [
        `A${index} := ${use("D")} v${index}`,
        `include ${use("D")}/f${index}.mk`,
      ]).flat();
      const project: Record<string, string> = {
        Makefile: lines("$(eval X := 1)", "D := mk", ...includes),
      };
      for (let index = 0; index < EVAL_CHAIN_LENGTH; index++) {
        project[`mk/f${index}.mk`] = lines(`B${index} = ${use(`A${index}`)} x`);
      }
      const called = await plan(project);

      expect(called.includedFiles.size).toBe(EVAL_CHAIN_LENGTH);
    },
    LARGE_INPUT_TIMEOUT_MS,
  );
});
