import { describe, expect, it } from "vitest";
import { allDefinitionSpans, definitionSpans } from "../../src/domain/make-call-sites.js";

/**
 * The one pass over a Makefile's sets (round 29) gives each variable the spans that the pass of
 * that variable alone gives, on texts with continuations, `define` blocks inside one another's
 * lines, prefixes, recipe lines and names that start alike.
 */
const TEXTS: readonly string[] = [
  "G := openapi-typescript\nGX := 1\nG.x = 2\n",
  "override export G ?= a \\\n  b \\\n  c\nH = 1\n",
  "define G\nH := 1\nendef\nH = 2\n",
  "define G\ndefine H\nx\nendef\nG := 1\n",
  "gen:\n\tG := not make\nG += x\n",
  "G = a \\\ndefine H\nendef\nH := 1\n",
  "G-=1\nG := 2\nexport H\nH != echo\n",
  "",
];

/** The names that a text could set, each word start it has. */
const namesOf = (text: string): string[] => [
  ...new Set(text.split(/[\s:?+!=\\]+/).filter((word) => /^[A-Za-z_]/.test(word))),
];

describe("allDefinitionSpans", () => {
  it.each(TEXTS)("allDefinitionSpans gives each name what definitionSpans gives: %j", (text) => {
    const all = allDefinitionSpans(text);

    const pairs = namesOf(text).map((name) => [name, all.get(name) ?? []]);

    expect(pairs).toEqual(namesOf(text).map((name) => [name, definitionSpans(text, name)]));
  });
});
