import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  joinedParts,
  NO_BASE_SCHEMAS,
  partsOf,
} from "../../../../src/application/transform/schema/base-parts.js";
import { baseSchemasAt } from "../../../../src/application/transform/schema/base-steps.js";
import type {
  BaseParts,
  BaseSchema,
} from "../../../../src/application/transform/schema/base-types.js";
import { SiblingParts } from "../../../../src/application/transform/schema/sibling-parts.js";
import { fakeTransformContext } from "../../../fakes/transform-context.js";

/** The parts of an `allOf` as bases of each other, against a list of the others for each part. */

const VALUE = { type: "string", enum: ["a"] };

const baseOf = (node: unknown): BaseSchema => ({
  pointer: "#/components/schemas/Part",
  node,
  inline: null,
  omitted: [],
  isInNullable: false,
  variant: null,
  holder: null,
  isAlternative: false,
});

const listOf = (items: BaseParts["items"]): BaseParts => ({ items, hasInline: false });

const node = fc.oneof(
  fc.uniqueArray(fc.constantFrom("a", "b", "c"), { maxLength: 2 }).map((names) => ({
    properties: Object.fromEntries(names.map((name) => [name, { items: VALUE }])),
  })),
  fc.constantFrom<unknown>({ items: VALUE }, { items: false }, { properties: null }, true, {}),
);
/** Lists that more than one part can hold, as two parts that extend the same schema do. */
const sharedLists = fc
  .array(node, { minLength: 1, maxLength: 3 })
  .map((nodes) => nodes.map((shared) => listOf([baseOf(shared)])));
const parts = sharedLists.chain((lists) =>
  fc.array(
    fc
      .record({ own: fc.array(node, { maxLength: 2 }), shared: fc.subarray(lists) })
      .map(({ own, shared }) =>
        own.length + shared.length === 0
          ? NO_BASE_SCHEMAS
          : listOf([...own.map(baseOf), ...shared]),
      ),
    { maxLength: 5 },
  ),
);
const step = fc.constantFrom<readonly [string] | readonly [string, string]>(
  ["properties", "a"],
  ["properties", "b"],
  ["items"],
);

function nodesOf(bases: BaseParts): unknown[] {
  return partsOf(bases, false).map((base) => base.node);
}

describe("SiblingParts", () => {
  it("except gives the bases a list of the other parts gives, at every step below", async () => {
    await fc.assert(
      fc.property(parts, fc.array(step, { maxLength: 3 }), (lists, steps) => {
        const { context } = fakeTransformContext();
        const siblings = new SiblingParts(lists.map((list, index) => ({ index, list })));
        const below = (bases: BaseParts) =>
          steps.reduce((at, segments) => baseSchemasAt(at, segments, context), bases);

        const shared = lists.map((_, index) => nodesOf(below(siblings.except(index))));

        const listed = lists.map((_, index) =>
          nodesOf(below(joinedParts(lists.filter((_list, other) => other !== index)))),
        );
        expect(shared).toEqual(listed);
      }),
    );
  });

  it("except of the only part is the shared empty list", () => {
    const only = new SiblingParts([{ index: 0, list: listOf([baseOf({})]) }]);

    expect(only.except(0)).toBe(NO_BASE_SCHEMAS);
  });
});
