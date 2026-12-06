import { describe, expect, it } from "vitest";
import { readMakeLines } from "../../src/domain/make-lines.js";

/** The recipe lines make reads, as text, and the uncertain lines, for one Makefile. */
function recipesOf(text: string) {
  const lines = readMakeLines(text);
  return {
    recipes: lines.rules.flatMap(({ recipes }) =>
      recipes.map(({ start, end }) => text.slice(start, end)),
    ),
    uncertain: lines.uncertain.map(({ start, end }) => text.slice(start, end)),
  };
}

describe("readMakeLines and .RECIPEPREFIX", () => {
  it.each([
    ["=", ".RECIPEPREFIX = >\ngen:\n> run\n", ["> run"]],
    [":=", ".RECIPEPREFIX := >\ngen:\n> run\n", ["> run"]],
    ["::=", ".RECIPEPREFIX ::= >\ngen:\n> run\n", ["> run"]],
    [":::=", ".RECIPEPREFIX :::= >\ngen:\n> run\n", ["> run"]],
    ["the first character", ".RECIPEPREFIX = >@\ngen:\n> run\n", ["> run"]],
    ["an empty value", ".RECIPEPREFIX = >\n.RECIPEPREFIX =\ngen:\n\trun\n", ["\trun"]],
    ["+= to the empty value", ".RECIPEPREFIX += >\ngen:\n> run\n", ["> run"]],
    ["+= after a value", ".RECIPEPREFIX = >\n.RECIPEPREFIX += @\ngen:\n> run\n", ["> run"]],
    [
      "+= of a reference after =",
      ".RECIPEPREFIX = >\n.RECIPEPREFIX += $(X)\ngen:\n> run\n",
      ["> run"],
    ],
    ["?=", ".RECIPEPREFIX ?= >\ngen:\n\trun\n", ["\trun"]],
    ["undefine", ".RECIPEPREFIX = >\nundefine .RECIPEPREFIX\ngen:\n> run\n", ["> run"]],
    ["a recursive reference", ".RECIPEPREFIX = $(X)\ngen:\n$(Y) run\n", ["$(Y) run"]],
    ["define", "define .RECIPEPREFIX\n>\nendef\ngen:\n> run\n", ["> run"]],
    ["a continued value", ".RECIPEPREFIX = \\\n >\ngen:\n> run\n", ["> run"]],
    ["a target-specific value", "gen: .RECIPEPREFIX = >\ngen:\n\trun\n", ["\trun"]],
    ["another variable", "RECIPEPREFIX = >\ngen:\n\trun\n", ["\trun"]],
  ])("readMakeLines reads a prefix set by %s", (_, text, recipes) => {
    expect(recipesOf(text)).toEqual({ recipes, uncertain: [] });
  });

  it.each([
    ["a conditional", "ifdef CI\n.RECIPEPREFIX = >\nendif\ngen:\n> run\n"],
    ["a simple reference", ".RECIPEPREFIX := $(X)\ngen:\n> run\n"],
    ["a shell", ".RECIPEPREFIX != echo '>'\ngen:\n> run\n"],
    ["+= of a reference after :=", ".RECIPEPREFIX := >\n.RECIPEPREFIX += $(X)\ngen:\n> run\n"],
    ["+= after an unknown value", ".RECIPEPREFIX := $(X)\n.RECIPEPREFIX += >\ngen:\n> run\n"],
  ])("readMakeLines takes a line after a prefix set by %s as uncertain", (_, text) => {
    expect(recipesOf(text)).toEqual({ recipes: [], uncertain: ["> run"] });
  });

  it("readMakeLines reads no further a tab line in a rule after an unknown prefix", () => {
    const text = ".RECIPEPREFIX := $(X)\ngen:\n\tGEN = x\n";

    const lines = readMakeLines(text);

    expect(lines.assignments.map(({ name }) => name)).toEqual([".RECIPEPREFIX"]);
    expect(lines.uncertain).toHaveLength(1);
  });

  it("readMakeLines drops the prefix after a continued recipe line", () => {
    const text = ".RECIPEPREFIX = >\ngen:\n> a \\\n>b\n";

    expect(recipesOf(text).recipes).toEqual(["> a \\\n>b"]);
  });

  // A prefix line after a line that only an expansion may make a rule head: make runs it for
  // that rule or stops on it, whatever the line holds, a reference too. The head line itself is
  // computed text, uncertain as well.
  it.each([
    ["a reference", "$(call head,gen)\n\t$(G) a.yaml\n", "\t$(G) a.yaml", "\t"],
    ["no reference", "$(call head,gen)\n\tnpx a\n", "\tnpx a", "\t"],
    ["a set prefix", ".RECIPEPREFIX = >\n$(H)\n> $(G)\n", "> $(G)", ">"],
  ])(
    "readMakeLines takes a prefix line with %s outside a rule as uncertain",
    (_, text, line, prefix) => {
      expect(
        readMakeLines(text).uncertain.map(({ start, end, recipePrefix }) => [
          text.slice(start, end),
          recipePrefix,
        ]),
      ).toEqual([
        [text.split("\n").at(-3), prefix],
        [line, prefix],
      ]);
    },
  );
});
