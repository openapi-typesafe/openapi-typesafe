import { describe, expect, it } from "vitest";
import { printNodes } from "../../../../src/application/print/print-nodes.js";
import { readsNever } from "../../../../src/application/transform/footer/never-reads.js";
import { TypeEvaluator } from "../../../../src/application/transform/footer/type-evaluation.js";
import {
  irArray,
  irBoolean,
  irIntersection,
  irKeyword,
  irNumber,
  irObject,
  irProperty,
  irRaw,
  irString,
  irUnion,
} from "../../../../src/domain/ir/constructors.js";
import type { IrType } from "../../../../src/domain/ir/nodes.js";
import { typeErrorsOf } from "../../../typescript-diagnostics.js";

/** Which properties of the same name make an intersection of objects `never`, as TypeScript says. */

const text = (value: string) => irString(value, "json");
const holding = (type: IrType, isOptional: boolean) =>
  irObject([irProperty({ kind: "identifier", text: "p" }, type, { isOptional })]);

const PROPERTY_TYPES: readonly IrType[] = [
  text("a"),
  irUnion([text("a"), text("b")]),
  irUnion([text("b"), irKeyword("null")]),
  irNumber(1),
  irBoolean(true),
  irKeyword("string"),
  irKeyword("number"),
  irKeyword("boolean"),
  irKeyword("null"),
  irKeyword("undefined"),
  irKeyword("unknown"),
  irKeyword("never"),
  irUnion([irKeyword("string"), irKeyword("null")]),
  irArray(text("a")),
  holding(irKeyword("string"), false),
  irIntersection([holding(text("a"), false), irObject([])]),
];

const PROPERTIES = PROPERTY_TYPES.flatMap((type) => [holding(type, false), holding(type, true)]);
const PAIRS = PROPERTIES.flatMap((one) => PROPERTIES.map((other) => irIntersection([one, other])));

/** `const cN: IsNever<{ p: … } & { p: … }> = answer;`, which compiles when the answer is right. */
function statementOf(type: IrType, position: number): string {
  const declaration = {
    kind: "typeAlias",
    name: `T${position}`,
    isExported: true,
    type,
    comments: [],
  } as const;
  const isNever = readsNever(new TypeEvaluator(new Map()), { kind: "type", type, deep: false });
  return `${printNodes([declaration])}export const c${position}: IsNever<T${position}> = ${isNever};`;
}

describe("properties that make an intersection never", () => {
  it("readsNever answers as TypeScript for each pair of property types", () => {
    const statements = PAIRS.map(statementOf);
    const helper = "type IsNever<T> = [T] extends [never] ? true : false;";

    expect(statements.filter((statement) => statement.endsWith("true;")).length).toBeGreaterThan(0);
    expect(typeErrorsOf([helper, ...statements].join("\n"))).toEqual([]);
  });

  it("readsNever reads a property type it does not model as one with values", () => {
    const type = irIntersection([
      holding(irRaw("Date"), false),
      holding(irKeyword("undefined"), false),
    ]);

    expect(readsNever(new TypeEvaluator(new Map()), { kind: "type", type, deep: false })).toBe(
      false,
    );
  });
});
