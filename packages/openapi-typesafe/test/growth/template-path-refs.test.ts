import { describe, expect, it } from "vitest";
import { withTemplatePathRefs } from "../../src/application/transform/document/path-template-refs.js";
import {
  irIndexedAccess,
  irProperty,
  irReference,
  irString,
} from "../../src/domain/ir/constructors.js";
import type { IrDeclaration } from "../../src/domain/ir/nodes.js";
import { GROWTH_FACTOR } from "../support/executed-blocks.js";

/** The interfaces of the smaller IR. */
const SMALL_SIZE = 100;

/**
 * A copy of the IR is work inside native built-ins (`structuredClone`, spreads), which the
 * executed-block counter of the growth tests does not see (ADR-021 rule 4); this guard counts the
 * new nodes instead. The reads of the IR are counted by the block counter through the entry point
 * (`test/growth/paths.test.ts`).
 */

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
