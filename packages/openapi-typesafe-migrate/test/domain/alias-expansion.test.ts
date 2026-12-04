import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { excessiveAliasOffset } from "../../src/domain/alias-expansion.js";
import {
  isDocumentString,
  type TreeNode,
  usedDocumentValues,
} from "../../src/domain/config-documents.js";

// The document readers are pure parsers, so the tests build trees with the real YAML one.
const reader = createYamlTextReader();

/** The trees of a YAML text that the reader reads. */
function treesOf(text: string): readonly TreeNode[] {
  const read = reader.read(text);
  if (read.kind !== "read") {
    throw new Error(`the test text does not read: ${text}`);
  }
  return read.documents;
}

/** The strings where they are used, as `key.path=value`. */
const usedStrings = (text: string): string[] =>
  usedDocumentValues(treesOf(text))
    .filter(isDocumentString)
    .map((value) => `${value.path.join(".")}=${value.value}`);

/** Anchors that each use the one before, `size` of them. */
function aliasChain(size: number): string {
  const anchor = (index: number): string => `x${index + 1}: &a${index + 1} [*a${index}]\n`;
  return `x0: &a0 [v]\n${Array.from({ length: size - 1 }, (_, index) => anchor(index)).join("")}`;
}

describe("usedDocumentValues and the targets of aliases", () => {
  it.each([
    ["the anchor defined last before the alias", "a: &k x\nb: &k y\nc: *k\n", "c=y"],
    ["an anchor before the alias, not one after it", "a: &k x\nc: *k\nb: &k y\n", "c=x"],
    ["the inner of two nested anchors of one name", "a: &k {b: &k y}\nc: *k\n", "c=y"],
    ["no node for an anchor that no node defines", "c: *k\n", undefined],
  ])("usedDocumentValues gives an alias %s", (_, text, expected) => {
    expect(usedStrings(text).filter((value) => value.startsWith("c"))).toEqual(
      expected === undefined ? [] : [expected],
    );
  });
});

// A document past the budget does not read, so the YAML reader's tests show the refusal.
describe("excessiveAliasOffset", () => {
  it("excessiveAliasOffset lets a block that every job reuses be read", () => {
    const jobs = Array.from({ length: 300 }, (_, index) => `j${index}: {<<: *d, script: [x]}\n`);
    const block = "{image: node, tags: [a, b, c], before_script: [x, y, z]}";
    const text = `.d: &d ${block}\n${jobs.join("")}`;

    expect(treesOf(text).map(excessiveAliasOffset)).toEqual([undefined]);
  });

  it("excessiveAliasOffset lets a short chain of anchors be read", () => {
    expect(treesOf(aliasChain(20)).map(excessiveAliasOffset)).toEqual([undefined]);
  });

  it("excessiveAliasOffset gives an alias whose anchor is missing no work of its own", () => {
    expect(treesOf("a: *k\n").map(excessiveAliasOffset)).toEqual([undefined]);
  });
});
