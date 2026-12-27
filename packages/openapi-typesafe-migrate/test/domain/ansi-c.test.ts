import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { decodeAnsiC } from "../../src/domain/shell-lexer/ansi-c.js";
import { bash5For } from "../support/bash-oracle.js";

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
    ["\\1411", "a1"],
    ["openapi-typescript\\0junk", "openapi-typescript"],
    ["openapi-typescript\\x00junk", "openapi-typescript"],
    ["ab\\u0000cd", "ab"],
    ["ab\\c@cd", "ab"],
    ["ab\\000cd", "ab"],
  ])("decodeAnsiC reads %s as bash does", (body, expected) => {
    expect(decodeAnsiC(body)).toBe(expected);
  });

  // A NUL ends the text of the quotes, and an octal escape has three digits at most.
  it.for(["\\1411", "a\\0b", "a\\x00b", "a\\u0000b", "a\\c@b", "openapi-\\x74ypescript"])(
    "decodeAnsiC reads %s as bash 5 does",
    (body, context) => {
      const bash = bash5For(context);
      const printed = spawnSync(bash, ["-c", `printf %s x$'${body}'y`], { encoding: "utf8" });

      expect(`x${decodeAnsiC(body)}y`).toBe(printed.stdout);
    },
  );

  it("decodeAnsiC keeps a \\U past the last code point as written", () => {
    expect(decodeAnsiC("\\U110000z")).toBe("\\U110000z");
  });
});
