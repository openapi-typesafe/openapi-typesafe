import { describe, expect, it } from "vitest";
import { candidateKeys } from "../../../../src/application/transform/document/path-key-candidates.js";
import type { TemplateShape } from "../../../../src/application/transform/document/template-key-match.js";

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

  it("candidateKeys of a boolean template finds the keys of each of its shapes", () => {
    const keys = [literal("/f/a/true"), literal("/f/a/false"), literal("/f/a/no")];
    const targets: TemplateShape[] = [
      { texts: ["/f/", "/true"], types: ["string"] },
      { texts: ["/f/", "/false"], types: ["string"] },
    ];

    expect(candidateKeys(keys)(targets)).toEqual([0, 1]);
  });
});
