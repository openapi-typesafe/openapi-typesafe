import { describe, expect, it } from "vitest";
import {
  EmptyEnumNameError,
  EnumNaming,
  enumDeclaration,
} from "../../../../src/application/transform/footer/enum-naming.js";

describe("EnumNaming", () => {
  it("enumName joins words and capitalizes the first character", () => {
    expect(new EnumNaming().enumName("/pet/my status")).toBe("PetMyStatus");
  });

  it.each([
    ["0 a-b", "value0AB"],
    ["\u{1D1B9}9 x", "value9X"],
    ["§9abc", "value9abc"],
    ["9abc", "value9abc"],
  ])("arrayName(%j) is the identifier %s", (name, expected) => {
    expect(new EnumNaming().arrayName(name)).toBe(expected);
  });

  it("enumName prefixes a name that starts with a digit after sanitizing it (legacy bug 15)", () => {
    expect(new EnumNaming().enumName("1a-b")).toBe("Value1aB");
  });

  it("enumName keeps a trailing invalid character after one was removed (original state)", () => {
    const naming = new EnumNaming();

    const names = ["a-", "b-", "c-"].map((name) => naming.enumName(name));

    expect(names).toEqual(["A", "B-", "C"]);
  });

  it("memberName resets the state when it rewrites a name", () => {
    const naming = new EnumNaming();

    naming.enumName("a-");
    naming.memberName("x y");

    expect(naming.enumName("b-")).toBe("B");
  });

  it("enumName of an empty name fails with EmptyEnumNameError", () => {
    expect(() => new EnumNaming().enumName("")).toThrow(EmptyEnumNameError);
  });

  it.each([
    ["/状態", "状態"],
    ["注文/状態", "注文状態"],
    ["статус заказа", "СтатусЗаказа"],
    ["/１号", "Value１号"],
    ["/🐱", "U1F431"],
    ["/🐱 🐶", "U1F431_U20_U1F436"],
    ["/-", "U2D"],
    ["/", "U2F"],
    // The upper case (U+A7CB) is newer than TypeScript's tables, so the letter stays.
    ["/\u{264}", "\u{264}"],
  ])("enumName(%j), a name without Latin letters, is %s", (name, expected) => {
    expect(new EnumNaming().enumName(name)).toBe(expected);
  });

  it("enumName without Latin letters follows from the name alone, in any order of names", () => {
    const names = ["a-", "/状態", "/支払状態", "/Order状態", "/状態🐱"];
    const other = ["/支払状態", "/状態🐱", "/状態"];
    const orders = [names, [...names].reverse(), names.flatMap((name) => ["b-", name])];

    for (const order of orders) {
      const naming = new EnumNaming();
      const byName = new Map(order.map((name) => [name, naming.enumName(name)]));

      expect(other.map((name) => byName.get(name))).toEqual(["支払状態", "状態", "状態"]);
    }
  });

  it("enumName with a Latin letter keeps the name of the original's state after such a name", () => {
    const naming = new EnumNaming();

    const names = ["a-", "/状態", "b--", "c-é"].map((name) => naming.enumName(name));

    // As in the original after `a-`, whose skipped check the second name ends.
    expect(names).toEqual(["A", "状態", "B", "CÉ"]);
  });

  it("arrayName starts a name of another script in lower case", () => {
    expect(new EnumNaming().arrayName("Статус")).toBe("статус");
  });

  it("arrayName lowercases the first character", () => {
    expect(new EnumNaming().arrayName("PetStatusValues")).toBe("petStatusValues");
  });

  it("memberName rewrites numbers, negatives, special and invalid characters", () => {
    const naming = new EnumNaming();

    const names = [1.5, -2, "a+", "a b", "é", "ok"].map((value) => naming.memberName(value));

    expect(names).toEqual(["Value1_5", "ValueMinus2", "aPlus", "a_b", '"é"', "ok"]);
  });

  it("memberName prefers the metadata name", () => {
    expect(new EnumNaming().memberName("a", { name: "Named" })).toBe("Named");
  });
});

describe("enumDeclaration", () => {
  it("enumDeclaration exports the enum and comments members with a description", () => {
    const members = { values: ["a", 1], metadata: [{ description: "  First  " }, undefined] };

    const declaration = enumDeclaration("E", members, new EnumNaming());

    expect(declaration).toEqual({
      kind: "enum",
      name: "E",
      isExported: true,
      members: [
        { name: "a", value: "a", comments: [{ kind: "line", text: " First" }] },
        { name: "Value1", value: 1, comments: [] },
      ],
      comments: [],
    });
  });
});

// Upstream #2807, #2812: an empty string value gave an empty member name.
// Upstream #2614: a quoted member name was not escaped, so `\` gave `"\"`.
describe("EnumNaming.memberName for names that must be quoted", () => {
  it.each([
    ["", '""'],
    ["\\", '"\\\\"'],
    ['"', '"\\""'],
  ])("memberName(%j) is %s", (value, name) => {
    expect(new EnumNaming().memberName(value)).toBe(name);
  });
});

// Upstream #2838: a line break in `x-enum-descriptions` ended the `//` comment early.
describe("enumDeclaration member comments with line breaks", () => {
  it.each([
    ["Code 100\nspanning two lines", " Code 100 spanning two lines"],
    ["a\r\nb\rc d e", " a b c d e"],
  ])("the comment of %j is one line", (description, text) => {
    const declaration = enumDeclaration(
      "Codes",
      { values: [100], metadata: [{ description }] },
      new EnumNaming(),
    );

    expect(declaration.members[0]?.comments).toEqual([{ kind: "line", text }]);
  });
});
