import { describe, expect, it } from "vitest";
import { decodeAnsiC } from "../../src/domain/shell-lexer/ansi-c.js";

// The expected texts are what GNU bash 5.3 prints for `printf %s $'…'`.
describe("decodeAnsiC", () => {
  it.each([
    ["openapi-\\x74ypescript", "openapi-typescript"],
    ["\\x6fpenapi", "openapi"],
    ["a\\u00e9b", "aéb"],
    ["\\U0001F600", "😀"],
    ["\\101\\102", "AB"],
    ["\\cA", "\u0001"],
    ["tab\\tx", "tab\tx"],
    ["\\a\\b\\e\\E\\f\\n\\r\\v", "\u0007\b\u001b\u001b\f\n\r\v"],
    ["\\\\ \\' \\\" \\?", "\\ ' \" ?"],
    ["\\q", "\\q"],
    ["\\x", "\\x"],
    ["end\\", "end\\"],
  ])("decodeAnsiC reads %s as bash does", (body, expected) => {
    expect(decodeAnsiC(body)).toBe(expected);
  });

  it("decodeAnsiC keeps a \\U past the last code point as written", () => {
    expect(decodeAnsiC("\\U110000z")).toBe("\\U110000z");
  });
});
