import { describe, expect, it } from "vitest";
import { interpolationsOf, literalAt } from "../../src/domain/just-expressions.js";

const spans = (text: string): string[] =>
  interpolationsOf(text).map(({ start, end }) => text.slice(start, end));

describe("interpolationsOf", () => {
  it.each([
    ["echo {{a}} {{b}}", ["{{a}}", "{{b}}"]],
    ['echo {{ "}}" + x }}', ['{{ "}}" + x }}']],
    ["echo {{a b {{\necho {{c}}", ["{{c}}"]],
    ["echo {{a", []],
    ["echo {{a\n}}", []],
  ])("interpolationsOf %j finds the interpolations its lines close", (text, expected) => {
    expect(spans(text)).toEqual(expected);
  });
});

describe("literalAt", () => {
  it.each([
    ['"a\\"b" x', 'a\\"b'],
    ["'a' x", "a"],
    ["'''a\nb''' x", "a\nb"],
    ["`ls` x", "ls"],
  ])("literalAt reads the literal at the start of %j", (text, content) => {
    expect(literalAt(text, 0)?.content).toBe(content);
  });

  it.each([['"a\nb"'], ["'a"], ["x"]])("literalAt reads no literal at the start of %j", (text) => {
    expect(literalAt(text, 0)).toBeUndefined();
  });
});
