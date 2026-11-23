import { describe, expect, it } from "vitest";
import { candidateKeys } from "../../src/application/transform/document/path-key-candidates.js";
import {
  coveringTemplateKeys,
  type KeyAssignability,
  type PathKey,
  type PathKeyPart,
} from "../../src/application/transform/document/path-key-overlaps.js";
import {
  isAssignableToTemplate,
  type TemplateShape,
} from "../../src/application/transform/document/template-key-match.js";
import { countingReads, growthRatio, LINEAR_GROWTH_LIMIT } from "./counting-reads.js";

const text = (value: string): PathKeyPart => ({ kind: "text", text: value });
const STRING_SLOT: PathKeyPart = { kind: "placeholder", type: "string" };

/**
 * `size` templates and `size` literals under one first text, as `/users/…` on Microsoft Graph.
 * Each template covers the literal of its own number and nothing else.
 */
function usersKeys(size: number): PathKey[] {
  return Array.from({ length: size }, (_, at): PathKey[] => [
    { kind: "template", parts: [text("/users/"), STRING_SLOT, text(`/p${at}`)] },
    { kind: "literal", url: `/users/me/p${at}` },
  ]).flat();
}

/** The same keys as TypeScript's key types: `/users/${string}/p<at>` and `/users/me/p<at>`. */
function usersShapes(size: number): TemplateShape[][] {
  return Array.from({ length: size }, (_, at): TemplateShape[][] => [
    [{ texts: ["/users/", `/p${at}`], types: ["string"] }],
    [{ texts: [`/users/me/p${at}`], types: [] }],
  ]).flat();
}

describe("path key overlaps growth", () => {
  it("coveringTemplateKeys under one shared first text checks each template linearly", () => {
    const checksAt = (size: number) => {
      let checks = 0;
      const counted: KeyAssignability = (source, target) => {
        checks += 1;
        return isAssignableToTemplate(source, target);
      };

      const covering = coveringTemplateKeys(usersKeys(size), undefined, counted);

      expect(covering.size).toBe(size);
      return checks;
    };

    expect(checksAt(1)).toBe(1);
    expect(growthRatio(checksAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("candidateKeys under one shared first text reads the keys linearly", () => {
    const readsAt = (size: number) => {
      const shapes = countingReads(usersShapes(size));
      const candidatesOf = candidateKeys(shapes.value);

      const candidates = usersShapes(size)
        .filter((_, at) => at % 2 === 0)
        .map((targets) => candidatesOf(targets));

      expect(candidates[0]).toEqual([0, 1]);
      return shapes.reads();
    };

    expect(growthRatio(readsAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("candidateKeys of templates with one first and last text finds their keys once", () => {
    // `/u/${string}/m<at>/${string}/a`: one list of candidates serves every template.
    const shapesAt = (size: number): TemplateShape[][] =>
      Array.from({ length: size }, (_, at): TemplateShape[] => [
        { texts: ["/u/", `/m${at}/`, "/a"], types: ["string", "string"] },
      ]);
    const readsAt = (size: number) => {
      const shapes = countingReads(shapesAt(size));
      const candidatesOf = candidateKeys(shapes.value);

      const candidates = shapesAt(size).map((targets) => candidatesOf(targets));

      expect(candidates[0]).toHaveLength(size);
      return shapes.reads();
    };

    expect(growthRatio(readsAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("candidateKeys of templates with one shared last text reads the keys linearly", () => {
    // `/r<at>/${string}/a` and `/r<at>/b`: every template ends with "/a", but few keys start
    // with its first text, and the literal under it ends with another text.
    const shapesAt = (size: number): TemplateShape[][] =>
      Array.from({ length: size }, (_, at): TemplateShape[][] => [
        [{ texts: [`/r${at}/`, "/a"], types: ["string"] }],
        [{ texts: [`/r${at}/b`], types: [] }],
      ]).flat();
    const readsAt = (size: number) => {
      const shapes = countingReads(shapesAt(size));
      const candidatesOf = candidateKeys(shapes.value);

      const candidates = shapesAt(size)
        .filter((_, at) => at % 2 === 0)
        .map((targets) => candidatesOf(targets));

      expect(candidates[1]).toEqual([2]);
      return shapes.reads();
    };

    expect(growthRatio(readsAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });
});
