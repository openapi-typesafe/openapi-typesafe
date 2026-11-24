import { describe, expect, it } from "vitest";
import { candidateKeys } from "../../src/application/transform/document/path-key-candidates.js";
import {
  checkedKeyOf,
  coveringTemplateKeys,
  keyShapesOf,
  type PathKey,
  type PathKeyPart,
} from "../../src/application/transform/document/path-key-overlaps.js";
import { countingReads, growthRatio, LINEAR_GROWTH_LIMIT } from "./counting-reads.js";

/**
 * `coveringTemplateKeys` checks each template against the keys `candidateKeys` gives it, and only
 * those. These guards count, at two sizes, the reads `candidateKeys` makes of the keys' shapes,
 * which is the walk over the candidates, the candidates it gives, and the reads the overlap check
 * makes of the checked keys, which a check of every key against every template makes quadratic.
 * Each shape is one that a walk over every key under a shared text makes quadratic.
 */

const STRING_SLOT: PathKeyPart = { kind: "placeholder", type: "string" };

/** A template with a `${string}` between each two texts; empty texts are left out. */
function template(...texts: string[]): PathKey {
  const parts = texts.flatMap((text, at): PathKeyPart[] => [
    ...(at === 0 ? [] : [STRING_SLOT]),
    ...(text === "" ? [] : [{ kind: "text" as const, text }]),
  ]);
  return { kind: "template", parts };
}

const literal = (url: string): PathKey => ({ kind: "literal", url });

const CYRILLIC_ZERO = 0x430;

/** A number written with one Cyrillic letter per digit. */
function cyrillic(at: number): string {
  return [...String(at)]
    .map((digit) => String.fromCharCode(CYRILLIC_ZERO + Number(digit)))
    .join("");
}

/** Pairs of a template and the one literal it covers, by number. */
type KeyPairs = (at: number) => [PathKey, PathKey];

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
  // `/users/${string}/r<at>-${string}`: a middle text with no inner segment.
  "a middle text without inner segment": (at) => [
    template("/users/", `/r${at}-`, ""),
    literal(`/users/x/r${at}-y`),
  ],
  // `/a/${string}-v<at>-${string}`: a middle text with no slash.
  "a middle text without a slash": (at) => [
    template("/a/", `-v${at}-`, ""),
    literal(`/a/x-v${at}-y`),
  ],
  // `/a/${string}v<at>-${string}`: a middle text that starts inside a word.
  "a word end before a separator": (at) => [
    template("/a/", `v${at}-`, ""),
    literal(`/a/xv${at}-y`),
  ],
  // `/a/${string}-v<at>${string}`: a middle text that ends inside a word.
  "a word start after a separator": (at) => [
    template("/a/", `-v${at}`, ""),
    literal(`/a/x-v${at}y`),
  ],
  // `/a/${string}/<at in Cyrillic letters>/${string}`: words in another script.
  "a non-ASCII word": (at) => [
    template("/a/", `/${cyrillic(at)}/`, ""),
    literal(`/a/x/${cyrillic(at)}/y`),
  ],
  // `/files/${string}.v<at>.${string}`: a version inside one segment.
  "a version between dots": (at) => [
    template("/files/", `.v${at}.`, ""),
    literal(`/files/x.v${at}.y`),
  ],
  // `/e/${string}/f(k=${string},v<at>=${string})`: an OData key with two values.
  "an OData key with two values": (at) => [
    template("/e/", "/f(k=", `,v${at}=`, ")"),
    literal(`/e/x/f(k=a,v${at}=b)`),
  ],
  // `/users/${string}/microsoft.graph.f<at>(x='${string}')`: an OData function key.
  "an OData function key": (at) => [
    template("/users/", `/microsoft.graph.f${at}(x='`, "')"),
    literal(`/users/x/microsoft.graph.f${at}(x='y')`),
  ],
};

function keysOf(pairs: KeyPairs, size: number): PathKey[] {
  return Array.from({ length: size }, (_, at) => pairs(at)).flat();
}

/** The reads of the key shapes and the candidates of every template, for `size` pairs. */
function walk(pairs: KeyPairs, size: number) {
  const shapes = countingReads(keysOf(pairs, size).map(keyShapesOf));
  const candidatesOf = candidateKeys(shapes.value);
  const candidates = keysOf(pairs, size)
    .filter((_, at) => at % 2 === 0)
    .map((key) => candidatesOf(keyShapesOf(key)));
  return { reads: shapes.reads(), candidates };
}

/** The reads of the checked keys and the covering keys, for `size` pairs. */
function cover(pairs: KeyPairs, size: number) {
  const checked = countingReads(keysOf(pairs, size).map(checkedKeyOf));
  const covering = coveringTemplateKeys(checked.value);
  return { reads: checked.reads(), covering };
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

    it(`coveringTemplateKeys of templates with ${name} reads the checked keys linearly`, () => {
      expect([...cover(pairs, 3).covering]).toEqual([0, 2, 4]);
      expect(growthRatio((size) => cover(pairs, size).reads)).toBeLessThan(LINEAR_GROWTH_LIMIT);
    });
  }
});
