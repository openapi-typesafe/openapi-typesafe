import { describe, expect, it } from "vitest";
import { declaredTypeLookup } from "../../src/application/transform/document/declared-types.js";
import { TypeEvaluator } from "../../src/application/transform/footer/type-evaluation.js";
import {
  irIndexedAccess,
  irProperty,
  irReference,
  irString,
  irStringIndexSignature,
} from "../../src/domain/ir/constructors.js";
import type { IrDeclaration, IrType } from "../../src/domain/ir/nodes.js";
import { countingReads, growthRatio, LINEAR_GROWTH_LIMIT } from "./counting-reads.js";

const keyOf = (at: number) => `/items/${at}`;

/** An interface of `size` properties, as `paths` and `components` are, and a string signature. */
function wideInterface(size: number): IrDeclaration[] {
  const members = Array.from({ length: size }, (_, at) =>
    irProperty({ kind: "string", value: keyOf(at) }, irString(`value ${at}`, "json")),
  );
  const signature = irStringIndexSignature("key", irString("other", "json"));
  return [
    {
      kind: "interface",
      name: "paths",
      isExported: true,
      members: [...members, signature],
      comments: [],
    },
  ];
}

/** `paths["/items/<at>"]` for every property: each reader reads every member once. */
function memberAccesses(size: number): IrType[] {
  return Array.from({ length: size }, (_, at) =>
    irIndexedAccess(irReference("paths"), irString(keyOf(at), "json")),
  );
}

describe("member reads growth", () => {
  it("declaredTypeLookup of every property of a wide interface reads it linearly", () => {
    const readsAt = (size: number) => {
      const declarations = countingReads(wideInterface(size));
      const lookup = declaredTypeLookup(declarations.value);

      const found = memberAccesses(size).map((type) => lookup(type));

      expect(found).toEqual(
        Array.from({ length: size }, (_, at) => irString(`value ${at}`, "json")),
      );
      return declarations.reads();
    };

    expect(growthRatio(readsAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("TypeEvaluator of every property of a wide interface reads it linearly", () => {
    const readsAt = (size: number) => {
      const declarations = countingReads(wideInterface(size));
      const evaluator = new TypeEvaluator(declarations.value);

      const found = memberAccesses(size).map((type) => evaluator.evaluate(type));

      expect(found.every((read) => read.kind === "type")).toBe(true);
      return declarations.reads();
    };

    expect(growthRatio(readsAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("TypeEvaluator of keys no property names reads the signatures linearly", () => {
    const readsAt = (size: number) => {
      const declarations = countingReads(wideInterface(size));
      const evaluator = new TypeEvaluator(declarations.value);
      const missing = (at: number) =>
        irIndexedAccess(irReference("paths"), irString(`/x/${at}`, "json"));

      const found = Array.from({ length: size }, (_, at) => evaluator.evaluate(missing(at)));

      expect(found.every((read) => read.kind === "type")).toBe(true);
      return declarations.reads();
    };

    expect(growthRatio(readsAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });
});
