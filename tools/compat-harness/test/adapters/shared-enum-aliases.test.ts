import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  addEnumDeclaration,
  aliasSharedEnums,
  type EnumDeclaration,
} from "../../src/adapters/shared-enum-aliases.ts";

/** The declaration of `text` inside `file`, with `printed` as its printed text. */
function declarationOf(file: string, text: string, printed = text): EnumDeclaration {
  const start = file.indexOf(text);
  return { printed, start, end: start + text.length, isExportedInPlace: true };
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

  it("aliasSharedEnums leaves the export of an enum exported by a list to that list", () => {
    const declaration = "enum A { X = 'x' }";
    const candidate = `${declaration}\nexport { A };\n`;
    const golden = new Map([["A", declarationOf(declaration, declaration)]]);
    const enums = new Map([
      ["A", { ...declarationOf(candidate, declaration), isExportedInPlace: false }],
    ]);

    expect(aliasSharedEnums(candidate, enums, golden, "/golden.ts")).toBe(
      'import { A } from "/golden.ts";\nexport { A };\n',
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

describe("addEnumDeclaration", () => {
  /** The enums `addEnumDeclaration` records for every enum of `text`, by name. */
  function recordEnums(text: string): Map<string, EnumDeclaration | null> {
    const sourceFile = ts.createSourceFile("/a.ts", text, ts.ScriptTarget.Latest, true);
    const enums = new Map<string, EnumDeclaration | null>();
    for (const statement of sourceFile.statements.filter(ts.isEnumDeclaration)) {
      addEnumDeclaration(enums, statement, sourceFile, statement.name.text);
    }
    return enums;
  }

  it("addEnumDeclaration records an enum of literal and implicit members by its span", () => {
    const text = "export enum A { X = 'x', Y = -1, Z, W = `w`, V = 2 }";

    expect(recordEnums(`\n${text}`).get("A")).toEqual({
      printed: "A",
      start: 1,
      end: 53,
      isExportedInPlace: true,
    });
  });

  it.each([
    ["a member that refers to another enum", "enum B { X = 'x' }\nenum A { X = B.X }"],
    ["a computed member", "enum A { X = 1 << 2 }"],
    ["a negated member that is not a number", "enum A { X = -B }"],
    ["a member with a non-minus prefix", "enum A { X = ~1 }"],
    ["a second declaration of the name", "enum A { X = 'x' }\nenum A { Y = 'y' }"],
  ])("addEnumDeclaration keeps an enum with %s apart", (_, text) => {
    expect(recordEnums(text).get("A")).toBeNull();
  });
});
