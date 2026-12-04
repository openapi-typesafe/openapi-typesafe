import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import {
  type AliasUseClasses,
  type DocumentValue,
  documentStrings,
  type TreeNode,
  usedDocumentValues,
} from "../../src/domain/config-documents.js";

// The document readers are pure parsers, so the tests build trees with the real YAML one.
const reader = createYamlTextReader();
const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The trees of a YAML text that the reader reads. */
function treesOf(text: string): readonly TreeNode[] {
  const read = reader.read(text);
  if (read.kind !== "read") {
    throw new Error(`the test text does not read: ${text}`);
  }
  return read.documents;
}

/** Each key its own use class, so every alias under a new key gives its node's values. */
const BY_KEY: AliasUseClasses<string> = {
  top: "",
  below: (owner, key) => (typeof key === "string" ? key : owner),
  nameOf: (owner) => owner,
};
/** One use class for every place. */
const ONE_CLASS: AliasUseClasses<string> = { top: "", below: () => "", nameOf: () => "" };

/** A value as `path=text`, an alias as `path->given`, an empty value as `path=`. */
function shown(value: DocumentValue): string {
  const path = value.path.join(".");
  if (value.kind === "alias") {
    return `${path}->${value.given.join(".")}`;
  }
  return value.kind === "scalar" ? `${path}=${value.value}` : `${path}=`;
}

const usedOf = (text: string, classes: AliasUseClasses<string> = BY_KEY): string[] =>
  usedDocumentValues(treesOf(text), classes).map(shown);

describe("usedDocumentValues and the targets of aliases", () => {
  it.each([
    ["the anchor defined last before the alias", "a: &k x\nb: &k y\nc: *k\n", ["c=y"]],
    ["an anchor before the alias, not one after it", "a: &k x\nc: *k\nb: &k y\n", ["c=x"]],
    ["the inner of two nested anchors of one name", "a: &k {b: &k y}\nc: *k\n", ["c=y"]],
    ["an empty value for an anchor that no node defines", "c: *k\n", ["c="]],
  ])("usedDocumentValues gives an alias %s", (_, text, expected) => {
    expect(usedOf(text).filter((value) => value.startsWith("c"))).toEqual(expected);
  });

  it("usedDocumentValues follows an anchor on an item of a list", () => {
    expect(usedOf(lines(".a: [&a x]", "b: *a"))).toEqual([".a.0=x", "b=x"]);
  });

  it("usedDocumentValues follows an alias inside an anchor and stops at one inside its own", () => {
    const text = lines(".a: &a x", ".b: &b [*a]", "c: *b", "d: &d [*d, y]");

    expect(usedOf(text)).toEqual([".a=x", ".b.0=x", "c.0=x", "d.0=", "d.1=y"]);
  });

  it("documentStrings does not follow aliases", () => {
    const text = lines(".a: &a x", "b: *a");

    expect(documentStrings(treesOf(text)).map((string) => string.path.join("."))).toEqual([".a"]);
  });
});

// Each node is read once per use class (ADR-048): a later alias of a class refers to the place
// where the values are given, so the work stays linear in the text and the aliases.
describe("usedDocumentValues and the use classes of aliases", () => {
  it("usedDocumentValues gives a node's values at the first alias of each class", () => {
    const text = lines(".a: &a [x]", "b: { s: [*a, z] }", "c: *a", "d: *a");

    expect(usedOf(text)).toEqual([".a.0=x", "b.s.0.0=x", "b.s.1=z", "c.0=x", "d.0=x"]);
  });

  it("usedDocumentValues refers a later alias of a class to where its values are given", () => {
    const text = lines(".a: &a [x]", "b: { s: *a }", "c: { s: *a }");

    expect(usedOf(text)).toEqual([".a.0=x", "b.s.0=x", "c.s->b.s"]);
  });

  it("usedDocumentValues counts the place where a node is written as its first use", () => {
    const text = lines("s: &a [x]", "b: { s: *a }");

    expect(usedOf(text)).toEqual(["s.0=x", "b.s->s"]);
  });

  it("usedDocumentValues reads a node used under one class only where it is written", () => {
    const text = lines(".a: &a {k: x}", "b: { <<: *a }", "c: { <<: *a }");

    expect(usedOf(text, ONE_CLASS)).toEqual([".a.k=x", "b.<<->.a", "c.<<->.a"]);
  });

  it("usedDocumentValues names where an alias's node is written", () => {
    const text = lines(".a: &a [x]", "b: { s: *a }", "c: { s: *a }");

    const [, , alias] = usedDocumentValues(treesOf(text), BY_KEY);

    expect(alias?.kind === "alias" ? alias.anchor : undefined).toEqual([".a"]);
  });

  it("usedDocumentValues reads anchors that each use the one before twice once each", () => {
    const anchors = Array.from({ length: 40 }, (_, index) => {
      return `a${index + 1}: &a${index + 1} {l: *a${index}, r: *a${index}}`;
    });

    const values = usedDocumentValues(treesOf(lines("a0: &a0 {s: x}", ...anchors)), BY_KEY);

    expect(values.filter((value) => value.kind === "scalar")).toHaveLength(3);
  });
});
