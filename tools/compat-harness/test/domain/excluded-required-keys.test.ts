import { describe, expect, it } from "vitest";
import { withoutExcludedRequiredKeys } from "../../src/domain/excluded-required-keys.ts";

const requiring = (name: string) =>
  `        Child: WithRequired<components["schemas"]["${name}"], "id" | "name"> & { a: string };`;
const plain = (name: string) => `        Child: components["schemas"]["${name}"] & { a: string };`;
const component = (key: string, type: string) => `        ${key}: ${type};`;

describe("withoutExcludedRequiredKeys", () => {
  it.each([
    ["a plain name", "Base", "Base"],
    ["a quoted name", '"old-base"', "old-base"],
    ["a readonly component", "readonly Base", "Base"],
  ])(
    "withoutExcludedRequiredKeys requires no key of an empty component with %s",
    (_, key, name) => {
      const empty = component(key, "Record<string, never>");

      const rewritten = withoutExcludedRequiredKeys(`${requiring(name)}\n${empty}`);

      expect(rewritten).toBe(`${plain(name)}\n${empty}`);
    },
  );

  it.each([
    ["has properties", component("Base", "{ id?: string }")],
    ["is empty under another name", component("Other", "Record<string, never>")],
  ])("withoutExcludedRequiredKeys keeps the keys of a component that %s", (_, line) => {
    const text = `${requiring("Base")}\n${line}`;

    expect(withoutExcludedRequiredKeys(text)).toBe(text);
  });
});
