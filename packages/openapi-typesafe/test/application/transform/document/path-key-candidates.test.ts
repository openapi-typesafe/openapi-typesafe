import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { candidateKeys } from "../../../../src/application/transform/document/path-key-candidates.js";
import {
  isAssignableToTemplate,
  type TemplatePlaceholder,
  type TemplateShape,
} from "../../../../src/application/transform/document/template-key-match.js";

const literal = (url: string): TemplateShape[] => [{ texts: [url], types: [] }];
const template = (...texts: string[]): TemplateShape[] => [
  { texts, types: texts.slice(1).map(() => "string" as const) },
];

describe("candidateKeys", () => {
  it("candidateKeys lists the keys in key order, not in the order of their texts", () => {
    const keys = [literal("/z/x/a"), template("/z/", "/a")];

    expect(candidateKeys(keys)(template("/z/", "/a"))).toEqual([0, 1]);
  });

  it("candidateKeys leaves out a key with the last text but another first text", () => {
    // More keys start with "/u/" than end with "/p", so the keys ending with "/p" are read.
    const keys = [
      template("/u/", "/p"),
      literal("/v/x/p"),
      literal("/u/x/p"),
      literal("/u/y/q"),
      literal("/u/z/r"),
    ];

    expect(candidateKeys(keys)(template("/u/", "/p"))).toEqual([0, 2]);
  });

  it("candidateKeys gives no key to a template with an inner segment no key has", () => {
    const keys = [literal("/u/x/a"), literal("/u/y/a")];

    expect(candidateKeys(keys)(template("/u/", "/zz/", ""))).toEqual([]);
  });

  it("candidateKeys reads only whole segments of a text that starts inside one", () => {
    // "-b/c/" starts inside the key's segment "a-b", so "-b" is no segment the key must have.
    const keys = [template("/u/", "-b/c/", ""), literal("/u/a-b/c/z")];

    expect(candidateKeys(keys)(template("/u/", "-b/c/", ""))).toEqual([0, 1]);
  });

  it("candidateKeys finds the keys whose segment starts with a text's end after its slash", () => {
    // "r5-" is the end of "/r5-"; a key with "r50-" or with "r5-" inside a segment has no fit.
    const keys = [
      literal("/u/x/r5-y"),
      literal("/u/x/r50-y"),
      template("/u/", "r5-y"),
      literal("/u/x/r6-y"),
      literal("/u/x/r7-y"),
    ];

    expect(candidateKeys(keys)(template("/u/", "/r5-", ""))).toEqual([0]);
  });

  it("candidateKeys of a middle text without a slash finds it inside a segment", () => {
    const keys = [literal("/u/ax-b"), literal("/u/b")];

    expect(candidateKeys(keys)(template("/u/", "x-", ""))).toEqual([0, 1]);
  });

  it("candidateKeys of a boolean template finds the keys of each of its shapes", () => {
    const keys = [literal("/f/a/true"), literal("/f/a/false"), literal("/f/a/no")];
    const targets: TemplateShape[] = [
      { texts: ["/f/", "/true"], types: ["string"] },
      { texts: ["/f/", "/false"], types: ["string"] },
    ];

    expect(candidateKeys(keys)(targets)).toEqual([0, 1]);
  });
});

const PROPERTY_SEED = 20_261_124;
const PROPERTY_RUNS = 2_000;

/** Short texts of path characters, so texts and segments often repeat and overlap. */
const shortText = fc.string({ unit: fc.constantFrom("a", "/", "-", "1"), maxLength: 4 });

const shapeOf = fc
  .array(fc.tuple(fc.constantFrom<TemplatePlaceholder>("string", "number"), shortText), {
    maxLength: 3,
  })
  .chain((parts) =>
    shortText.map(
      (first): TemplateShape => ({
        texts: [first, ...parts.map(([, text]) => text)],
        types: parts.map(([type]) => type),
      }),
    ),
  );

describe("candidateKeys property", () => {
  it("candidateKeys gives every key with a shape assignable to the template", () => {
    fc.assert(
      fc.property(fc.array(shapeOf, { maxLength: 8 }), shapeOf, (sources, target) => {
        const keys = sources.map((source) => [source]);
        const assignable = sources.flatMap((source, at) =>
          isAssignableToTemplate(source, target) ? [at] : [],
        );

        expect(candidateKeys(keys)([target])).toEqual(expect.arrayContaining(assignable));
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    );
  });
});
