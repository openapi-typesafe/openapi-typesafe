import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isAssignableToTemplate,
  type TemplatePlaceholder,
  type TemplateShape,
} from "../../../../src/application/transform/document/template-key-match.js";
import { segmentsOf } from "../../../../src/application/transform/footer/template-segments.js";
import { TemplateTrie } from "../../../../src/application/transform/footer/template-trie.js";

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
/** Equal literal segments after a placeholder: a walk of a state per segment pair throws here. */
const REPEATED_SEGMENTS = 10_000;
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

  it("segmentsOf of a placeholder that holds a slash in its segment drops the text after", () => {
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

  it("matches with a key that ends in other segments than a template misses it", () => {
    const tails = trieOf([shape(["/", "/a/b"], ["string"]), shape(["/", "/b"], ["string"])]);

    expect([...tails.matches(shape(["/x/b/a"]))]).toEqual([]);
    expect([...tails.matches(shape(["/x/a/b"]))].sort()).toEqual([0, 1]);
  });

  it("matches with a key misses a template whose placeholder would hold no segment of it", () => {
    const tails = trieOf([shape(["/", "/a"], ["string"]), shape(["/a/", "/b"], ["string"])]);

    expect([...tails.matches(shape(["/a"]))]).toEqual([]);
    expect([...tails.matches(shape(["/a/b"]))]).toEqual([]);
  });

  it("matches with a key whose segment starts with a literal template segment misses it", () => {
    const literals = trieOf([shape(["/ab/c"])]);

    expect([...literals.matches(shape(["/ab", "/c"], ["string"]))]).toEqual([]);
  });

  // An index signature of `paths` always holds a placeholder, but the trie takes any shape: a
  // template with none is the one key of its text.
  it("matches with a key equal to a template without a placeholder finds it", () => {
    const plain = trieOf([shape(["/a/b"]), shape(["/a"])]);

    expect([...plain.matches(shape(["/a/b"]))]).toEqual([0]);
  });

  it("matches with a key finds a placeholder segment right after another", () => {
    const placeholders = trieOf([shape(["/", "/", ""], ["string", "string"])]);

    expect([...placeholders.matches(shape(["/x/y"]))]).toEqual([0]);
  });

  it("matches with a key reads each of its segments into one template segment only", () => {
    const twice = trieOf([shape(["/", "/a/a"], ["string"])]);

    expect([...twice.matches(shape(["/a/a"]))]).toEqual([]);
    expect([...twice.matches(shape(["/x/a/a"]))]).toEqual([0]);
  });

  // The node below `{a}` has more children than key ids left after it, so it reads the key
  // instead of searching it; a child it finds still starts after the segment that matched it.
  it("matches with a key read below a placeholder uses each read segment once from the first", () => {
    const read = trieOf([
      shape(["/", "/a/", ""], ["string", "string"]),
      shape(["/", "/c"], ["string"]),
      shape(["/", "/d"], ["string"]),
    ]);

    expect([...read.matches(shape(["/x/a"]))]).toEqual([]);
    expect([...read.matches(shape(["/x/c"]))]).toEqual([1]);
    expect([...read.matches(shape(["/x/a/y"]))]).toEqual([0]);
  });

  it("matches with a key of many equal segments after a placeholder does not throw", () => {
    const repeated = "/s".repeat(REPEATED_SEGMENTS);
    const repeats = trieOf([shape(["/", repeated], ["string"])]);

    expect([...repeats.matches(shape([`/{a}${repeated}`]))]).toEqual([0]);
  });

  it("matches with any key finds every template the key is assignable to", async () => {
    await fc.assert(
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
