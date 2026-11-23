import { describe, expect, it } from "vitest";
import { aliasSharedEnums, type EnumDeclaration } from "../../src/adapters/shared-enum-aliases.ts";

/** The declaration of `text` inside `file`, with `printed` as its printed text. */
function declarationOf(file: string, text: string, printed = text): EnumDeclaration {
  const start = file.indexOf(text);
  return { printed, start, end: start + text.length };
}

describe("aliasSharedEnums", () => {
  it("aliasSharedEnums replaces each shared enum in place, whatever the map order", () => {
    const first = "export enum A { X = 'x' }";
    const second = "export enum B { Y = 'y' }";
    const candidate = `${first}\ntype T = A;\n${second}\n`;
    const golden = new Map([
      ["A", declarationOf(first, first)],
      ["B", declarationOf(second, second)],
    ]);
    // Later declaration first: the replacement must still follow the order in the text.
    const enums = new Map([
      ["B", declarationOf(candidate, second)],
      ["A", declarationOf(candidate, first)],
    ]);

    const aliased = aliasSharedEnums(candidate, enums, golden, "/golden.ts");

    expect(aliased).toBe(
      'import { A } from "/golden.ts"; export { A };\ntype T = A;\n' +
        'import { B } from "/golden.ts"; export { B };\n',
    );
  });

  it("aliasSharedEnums keeps enums of other text and enums declared twice", () => {
    const own = "export enum A { X = 'x' }";
    const candidate = `${own}\nexport enum B { Y = 'y' }\n`;
    const golden = new Map([
      ["A", declarationOf(own, own, "other text")],
      ["B", null],
    ]);
    const enums = new Map([
      ["A", declarationOf(candidate, own)],
      ["B", declarationOf(candidate, "export enum B { Y = 'y' }")],
    ]);

    expect(aliasSharedEnums(candidate, enums, golden, "/golden.ts")).toBe(candidate);
  });
});
