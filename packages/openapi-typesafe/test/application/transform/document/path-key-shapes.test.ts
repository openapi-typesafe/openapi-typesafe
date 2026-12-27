import { describe, expect, it } from "vitest";
import { candidateKeys } from "../../../../src/application/transform/document/path-key-candidates.js";
import {
  checkedKeyOf,
  coveringTemplateKeys,
  keyShapesOf,
  type PathKey,
  type PathKeyPart,
} from "../../../../src/application/transform/document/path-key-overlaps.js";

/**
 * `coveringTemplateKeys` checks each template against the keys `candidateKeys` gives it, and only
 * those (ADR-047). Each shape is one that a walk over every key under a shared text makes
 * quadratic; these tests check what each finds, and `test/growth/paths.test.ts` checks that a
 * whole run over many keys of each shape grows linearly.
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

/** The candidates of every second key (each template), for `size` pairs. */
function candidatesOf(pairs: KeyPairs, size: number): number[][] {
  const candidatesAt = candidateKeys(keysOf(pairs, size).map(keyShapesOf));
  return keysOf(pairs, size)
    .filter((_, at) => at % 2 === 0)
    .map((key) => [...candidatesAt(keyShapesOf(key))]);
}

describe("path key shapes", () => {
  for (const [name, pairs] of Object.entries(SHAPES)) {
    it(`candidateKeys of a template with ${name} gives it the key it covers`, () => {
      expect(candidatesOf(pairs, 1)).toEqual([[0, 1]]);
    });

    it(`coveringTemplateKeys of templates with ${name} finds each template`, () => {
      const covering = coveringTemplateKeys(keysOf(pairs, 3).map(checkedKeyOf));

      expect([...covering]).toEqual([0, 2, 4]);
    });
  }
});
