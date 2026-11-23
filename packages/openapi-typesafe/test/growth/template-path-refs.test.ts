import { describe, expect, it } from "vitest";
import { withTemplatePathRefs } from "../../src/application/transform/document/path-template-refs.js";
import {
  irIndexedAccess,
  irProperty,
  irRaw,
  irReference,
  irString,
} from "../../src/domain/ir/constructors.js";
import type { IrDeclaration } from "../../src/domain/ir/nodes.js";
import {
  countingReads,
  GROWTH_FACTOR,
  growthRatio,
  LINEAR_GROWTH_LIMIT,
  SMALL_SIZE,
} from "./counting-reads.js";

const URL = "/items/{id}";
const TEMPLATE = `\`/items/\${number}\``;
const KEYS = new Map([[URL, TEMPLATE]]);

/** `size` interfaces of one property each, and one alias that indexes `paths` by the URL. */
function declarations(size: number): IrDeclaration[] {
  const interfaces = Array.from(
    { length: size },
    (_, at): IrDeclaration => ({
      kind: "interface",
      name: `Schema${at}`,
      isExported: true,
      members: [irProperty({ kind: "string", value: "name" }, irString(`value ${at}`, "json"))],
      comments: [],
    }),
  );
  const alias: IrDeclaration = {
    kind: "typeAlias",
    name: "Item",
    isExported: true,
    type: irIndexedAccess(irReference("paths"), irString(URL, "json")),
    comments: [],
  };
  return [...interfaces, alias];
}

/** Every object and array in a value. */
function objectsOf(value: unknown, found = new Set<unknown>()): Set<unknown> {
  if (typeof value === "object" && value !== null && !found.has(value)) {
    found.add(value);
    for (const child of Object.values(value)) {
      objectsOf(child, found);
    }
  }
  return found;
}

describe("template path refs growth", () => {
  it("withTemplatePathRefs reads a large IR linearly and never changes it", () => {
    const readsAt = (size: number) => {
      const input = countingReads(declarations(size));

      const written = withTemplatePathRefs(input.value, KEYS);

      expect(written.at(-1)).toMatchObject({ type: { index: irRaw(TEMPLATE) } });
      return input.reads();
    };

    expect(growthRatio(readsAt)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("withTemplatePathRefs makes as many new nodes for a large IR as for a small one", () => {
    const newNodesAt = (size: number) => {
      const input = declarations(size);
      const inputObjects = objectsOf(input);

      const written = withTemplatePathRefs(input, KEYS);

      return [...objectsOf(written)].filter((node) => !inputObjects.has(node)).length;
    };

    expect(newNodesAt(SMALL_SIZE * GROWTH_FACTOR)).toBe(newNodesAt(SMALL_SIZE));
  });
});
