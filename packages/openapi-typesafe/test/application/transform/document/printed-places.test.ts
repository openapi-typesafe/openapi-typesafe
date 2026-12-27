import { describe, expect, it } from "vitest";
import { namesInText } from "../../../../src/application/transform/document/printed-places.js";

describe("namesInText", () => {
  it.each([
    ["a reference", "Pet", ["Pet"]],
    ["keywords", "string | null | undefined", []],
    ["a string literal", '"Pet" | Mode', ["Mode"]],
    ["an escaped quote in a literal", "'a\\'Pet' | Mode", ["Mode"]],
    ["a template literal", "`Pet` | Mode", ["Mode"]],
    ["a block comment", "/* Pet */ Mode", ["Mode"]],
    ["a line comment", "Mode // Pet", ["Mode"]],
    ["a member key", "{ pet?: Mode; readonly owner: Owner }", ["Mode", "Owner"]],
    ["spaces around the optional mark", "{ pet ? : Mode }", ["Mode"]],
    ["an index signature key", "{ [key: string]: Mode }", ["Mode"]],
  ])("namesInText reads %s", (_name, text, names) => {
    expect(namesInText(text)).toEqual(names);
  });

  it.each([
    ["string", 'Mode | "Pet'],
    ["template literal", "Mode | `Pet"],
    ["block comment", "Mode /* Pet"],
  ])("namesInText reads an unclosed %s to the end of the text", (_name, text) => {
    expect(namesInText(text)).toEqual(["Mode"]);
  });
});
