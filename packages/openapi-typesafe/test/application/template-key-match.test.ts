import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isAssignableToTemplate,
  isNumberText,
  type TemplatePlaceholder,
  type TemplateShape,
} from "../../src/application/transform/document/template-key-match.js";
import { referenceIsAssignableToTemplate } from "../fakes/reference-template-key-match.js";

/** TypeScript's assignability of key types to template literal types (upstream #1752). */

/** A shape from texts and placeholders in turn: `shape("/a/", "string", "")`. */
function shape(...parts: string[]): TemplateShape {
  const texts = parts.filter((_, index) => index % 2 === 0);
  const types = parts.filter((_, index) => index % 2 === 1) as TemplatePlaceholder[];
  return { texts, types };
}

const literal = (text: string): TemplateShape => ({ texts: [text], types: [] });

describe("isAssignableToTemplate", () => {
  it("isAssignableToTemplate with the same texts compares placeholder by placeholder", () => {
    const numbered = shape("/a/", "number", "/b");
    const any = shape("/a/", "string", "/b");

    expect(isAssignableToTemplate(numbered, any)).toBe(true);
    expect(isAssignableToTemplate(any, numbered)).toBe(false);
  });

  it("isAssignableToTemplate of a literal checks a number placeholder with the number rule", () => {
    const line = shape("/l/", "number", "");

    expect(isAssignableToTemplate(literal("/l/1.5"), line)).toBe(true);
    expect(isAssignableToTemplate(literal("/l/x"), line)).toBe(false);
  });

  it("isAssignableToTemplate matches a placeholder of the source to a number placeholder", () => {
    const target = shape("/", "string", "/", "number", "");

    expect(isAssignableToTemplate(shape("/a/", "number", ""), target)).toBe(true);
    expect(isAssignableToTemplate(shape("/a/x", "number", ""), target)).toBe(false);
    expect(isAssignableToTemplate(shape("/a/", "string", ""), target)).toBe(false);
  });

  it("isAssignableToTemplate fails when a text of the target is missing", () => {
    expect(isAssignableToTemplate(literal("/a"), shape("/", "string", "/", "string", ""))).toBe(
      false,
    );
  });

  it("isAssignableToTemplate gives adjacent placeholders one character, or the next text", () => {
    const adjacent = shape("/", "string", "", "string", "");

    expect(isAssignableToTemplate(literal("/ab"), adjacent)).toBe(true);
    expect(isAssignableToTemplate(shape("/", "string", ""), adjacent)).toBe(true);
    expect(isAssignableToTemplate(literal("/"), adjacent)).toBe(false);
  });

  it("isAssignableToTemplate fails a key without the target's first or last text", () => {
    const target = shape("/a/", "string", "/b");

    expect(isAssignableToTemplate(literal("/a"), target)).toBe(false);
    expect(isAssignableToTemplate(literal("/c/x/b"), target)).toBe(false);
    expect(isAssignableToTemplate(literal("/a/x/c"), target)).toBe(false);
  });

  it("isAssignableToTemplate reads a target text that starts in a later text of the source", () => {
    const target = shape("/", "string", "/end", "");

    expect(isAssignableToTemplate(shape("/a", "number", "/end"), target)).toBe(true);
  });
});

describe("isAssignableToTemplate positions", () => {
  it("isAssignableToTemplate reads a later text of the source from its start", () => {
    const target = shape("/", "string", "/", "string", "");

    expect(isAssignableToTemplate(shape("/abcd", "string", "/y"), target)).toBe(true);
  });

  it("isAssignableToTemplate leaves the target's last text out of the last inference", () => {
    expect(isAssignableToTemplate(literal("/a/5/x"), shape("/a/", "number", "/x"))).toBe(true);
  });
});

describe("isNumberText", () => {
  it("isNumberText accepts finite numbers and rejects an empty or other text", () => {
    expect(isNumberText("-1.5e3")).toBe(true);
    expect(isNumberText("")).toBe(false);
    expect(isNumberText("Infinity")).toBe(false);
  });
});

const PROPERTY_SEED = 20_261_123;
const PROPERTY_RUNS = 20_000;

/**
 * Short texts of path characters, numbers among them, so texts often repeat and overlap: a
 * Cyrillic letter, a surrogate pair, a lone surrogate, the last ASCII and the first other code
 * unit too, and number forms a number placeholder takes.
 */
const shortText = fc.string({
  unit: fc.constantFrom(
    "a",
    "1",
    "/",
    ".",
    "-",
    "e",
    "+",
    "я",
    "😀",
    "1e5",
    "-1.5",
    "\u007f",
    "\u0080",
    "\udc00",
  ),
  maxLength: 4,
});

const shapes = fc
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

describe("isAssignableToTemplate scan", () => {
  it("isAssignableToTemplate decides every pair as the scan that keeps its inferences", async () => {
    await fc.assert(
      fc.property(shapes, shapes, (source, target) => {
        expect(isAssignableToTemplate(source, target)).toBe(
          referenceIsAssignableToTemplate(source, target),
        );
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    );
  });
});
