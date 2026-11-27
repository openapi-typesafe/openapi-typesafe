import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isAssignableToTemplate,
  type TemplatePlaceholder,
  type TemplateShape,
} from "../../../../src/application/transform/document/template-key-match.js";
import {
  segmentsOf,
  TemplateTrie,
} from "../../../../src/application/transform/footer/template-trie.js";

/** A shape from texts and the placeholders between them. */
function shape(texts: string[], types: TemplatePlaceholder[] = []): TemplateShape {
  return { texts, types };
}

/** The trie of the templates, each with its index. */
function trieOf(templates: readonly TemplateShape[]): TemplateTrie {
  const trie = new TemplateTrie();
  templates.forEach((template, index) => {
    trie.add(template, index);
  });
  return trie;
}

const PROPERTY_RUNS = 3000;
const TEXTS = ["", "/", "a", "/a", "a/", "/a/", "ab", "/ab/", "b", "1", "/1", "-", "."];

/** A shape of up to three placeholders, whose texts often hold slashes. */
const shapeArbitrary = fc
  .array(fc.constantFrom<TemplatePlaceholder>("string", "number"), { maxLength: 3 })
  .chain((types) =>
    fc
      .array(fc.array(fc.constantFrom(...TEXTS), { maxLength: 3 }), {
        minLength: types.length + 1,
        maxLength: types.length + 1,
      })
      .map((parts) =>
        shape(
          parts.map((part) => part.join("")),
          types,
        ),
      ),
  );

describe("segmentsOf", () => {
  it("segmentsOf of a template keeps the text before each segment's placeholder", () => {
    const segments = segmentsOf(
      shape(["/api/", "/items", ".v", ""], ["number", "string", "string"]),
    );

    expect(segments).toEqual([
      { literal: "", leading: "" },
      { literal: "api", leading: "api" },
      { literal: undefined, leading: "" },
      { literal: undefined, leading: "items" },
    ]);
  });

  it("segmentsOf of a placeholder that holds a slash in its segment drops the text after it", () => {
    expect(segmentsOf(shape(["/x", "y/z"], ["string"]))).toEqual([
      { literal: "", leading: "" },
      { literal: undefined, leading: "x" },
      { literal: "z", leading: "z" },
    ]);
  });
});

describe("TemplateTrie", () => {
  const templates = [
    shape(["/api/", "/items0"], ["number"]),
    shape(["/api/", "/items1"], ["number"]),
    shape(["/api/items", ""], ["string"]),
    shape(["/", "/items0"], ["string"]),
    shape(["/api/", ""], ["string"]),
  ];
  const trie = trieOf(templates);

  it("matches with a key walks only the literal segments it holds", () => {
    expect([...trie.matches(shape(["/api/", "/items1"], ["number"]))].sort()).toEqual([1, 4]);
  });

  it("matches with a key lets a placeholder segment hold several key segments", () => {
    expect([...trie.matches(shape(["/api/a/b/items0"]))].sort()).toEqual([0, 3, 4]);
  });

  it("matches with a key matches a segment's leading text by prefix within the segment", () => {
    expect([...trie.matches(shape(["/api/items5"]))].sort()).toEqual([2, 4]);
  });

  it("matches with a key whose segment is a placeholder misses a literal template segment", () => {
    expect([...trie.matches(shape(["/", "/", ""], ["string", "string"]))]).toEqual([]);
  });

  it("matches with any key finds every template the key is assignable to", () => {
    fc.assert(
      fc.property(fc.array(shapeArbitrary, { maxLength: 6 }), shapeArbitrary, (all, key) => {
        const found = trieOf(all).matches(key);

        const missed = all.filter(
          (template, index) => isAssignableToTemplate(key, template) && !found.has(index),
        );
        expect(missed).toEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
