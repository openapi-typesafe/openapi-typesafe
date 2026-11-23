import { describe, expect, it } from "vitest";
import { candidateKeys } from "../../src/application/transform/document/path-key-candidates.js";
import {
  coveringTemplateKeys,
  type PathKey,
  type PathKeyPart,
} from "../../src/application/transform/document/path-key-overlaps.js";
import type { TemplateShape } from "../../src/application/transform/document/template-key-match.js";
import { countingReads, growthRatio, LINEAR_GROWTH_LIMIT } from "./counting-reads.js";

/**
 * `coveringTemplateKeys` checks each template against the keys `candidateKeys` gives it, and only
 * those. These guards count, at two sizes, the reads `candidateKeys` makes of the keys' shapes,
 * which is the walk over the candidates, and the candidates it gives, which is the checks
 * `coveringTemplateKeys` makes. Each shape is one that a walk over every key under a shared text
 * makes quadratic.
 */

const template = (...texts: string[]): TemplateShape[] => [
  { texts, types: texts.slice(1).map(() => "string" as const) },
];
const literal = (url: string): TemplateShape[] => [{ texts: [url], types: [] }];

/** Pairs of a template and the one literal it covers, by number. */
type KeyPairs = (at: number) => [TemplateShape[], TemplateShape[]];

const SHAPES: Record<string, KeyPairs> = {
  // `/users/${string}/p<at>`: one first text, as on Microsoft Graph.
  "one first text": (at) => [template("/users/", `/p${at}`), literal(`/users/me/p${at}`)],
  // `/r<at>/${string}/a`: one last text, which every template ends with.
  "one last text": (at) => [template(`/r${at}/`, "/a"), literal(`/r${at}/x/a`)],
  // `/u/${string}/m<at>/${string}/a`: one first and one last text.
  "one first and last text": (at) => [
    template("/u/", `/m${at}/`, "/a"),
    literal(`/u/x/m${at}/y/a`),
  ],
  // `/users/${string}/r<at>/${string}`: ends with a placeholder, as most Graph templates do.
  "a last placeholder": (at) => [template("/users/", `/r${at}/`, ""), literal(`/users/x/r${at}/y`)],
};

function keysOf(pairs: KeyPairs, size: number): TemplateShape[][] {
  return Array.from({ length: size }, (_, at) => pairs(at)).flat();
}

/** The reads of the keys and the candidates of every template, for `size` pairs. */
function walk(pairs: KeyPairs, size: number) {
  const keys = countingReads(keysOf(pairs, size));
  const candidatesOf = candidateKeys(keys.value);
  const candidates = keysOf(pairs, size)
    .filter((_, at) => at % 2 === 0)
    .map((targets) => candidatesOf(targets));
  return { reads: keys.reads(), candidates };
}

describe("path key overlaps growth", () => {
  for (const [name, pairs] of Object.entries(SHAPES)) {
    it(`candidateKeys of templates with ${name} reads the keys linearly`, () => {
      expect(walk(pairs, 1).candidates).toEqual([[0, 1]]);
      expect(growthRatio((size) => walk(pairs, size).reads)).toBeLessThan(LINEAR_GROWTH_LIMIT);
    });

    it(`candidateKeys of templates with ${name} gives each a fixed number of candidates`, () => {
      const candidatesAt = (size: number) =>
        walk(pairs, size).candidates.reduce((total, list) => total + list.length, 0);

      expect(growthRatio(candidatesAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
    });
  }

  it("coveringTemplateKeys of templates with a last placeholder finds each covered literal", () => {
    const STRING_SLOT: PathKeyPart = { kind: "placeholder", type: "string" };
    const text = (value: string): PathKeyPart => ({ kind: "text", text: value });
    const keys = Array.from({ length: 2_000 }, (_, at): PathKey[] => [
      { kind: "template", parts: [text("/users/"), STRING_SLOT, text(`/r${at}/`), STRING_SLOT] },
      { kind: "literal", url: `/users/x/r${at}/y` },
    ]).flat();

    expect(coveringTemplateKeys(keys).size).toBe(2_000);
  });
});
