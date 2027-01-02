import * as fc from "fast-check";
import lowestTs from "typescript-5.4";
import { describe, expect, it } from "vitest";
import { EnumNaming } from "../../../../src/application/transform/footer/enum-naming.js";

/** Every enum name must be an identifier for the lowest supported TypeScript (ADR-019). */

const CODE_POINT_COUNT = 0x110000;
const SURROGATES = { first: 0xd800, last: 0xdfff };
const ASCII_IDENTIFIER_CHARACTER_RE = /[A-Za-z_$0-9]/;

function isIdentifier(text: string): boolean {
  const { ESNext } = lowestTs.ScriptTarget;
  return [...text].every((character, index) => {
    const point = character.codePointAt(0) as number;
    return index === 0
      ? lowestTs.isIdentifierStart(point, ESNext)
      : lowestTs.isIdentifierPart(point, ESNext);
  });
}

const otherScriptName = fc
  .string({ unit: "binary", minLength: 1 })
  .filter((name) => !ASCII_IDENTIFIER_CHARACTER_RE.test(name));

describe("enum names without an ASCII identifier character", () => {
  it("enumName and arrayName of any such name are identifiers", async () => {
    await fc.assert(
      fc.property(otherScriptName, (name) => {
        expect(isIdentifier(new EnumNaming().enumName(name)), name).toBe(true);
        expect(isIdentifier(new EnumNaming().arrayName(name)), name).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it("enumName and arrayName of each single character are identifiers", () => {
    const naming = new EnumNaming();
    const characters = Array.from({ length: CODE_POINT_COUNT }, (_, point) => point)
      .filter((point) => point < SURROGATES.first || point > SURROGATES.last)
      .map((point) => String.fromCodePoint(point))
      .filter((character) => !ASCII_IDENTIFIER_CHARACTER_RE.test(character));

    const wrong = characters.filter(
      (character) =>
        !isIdentifier(naming.enumName(character)) || !isIdentifier(naming.arrayName(character)),
    );

    expect(wrong).toEqual([]);
  });

  it("enumName of any such name is an identifier after any other name", async () => {
    await fc.assert(
      fc.property(otherScriptName, fc.string({ minLength: 1 }), (name, before) => {
        const naming = new EnumNaming();
        naming.enumName(before);

        expect(isIdentifier(naming.enumName(name)), name).toBe(true);
      }),
    );
  });
});
