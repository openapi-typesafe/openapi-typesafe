import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { OWN_SLOT } from "../../../../src/application/transform/schema/schema-rule.js";
import { SharedSlots } from "../../../../src/application/transform/schema/shared-slots.js";

const step = fc.oneof(
  fc.constantFrom(["items"], ["additionalProperties"]),
  fc.tuple(fc.constant("prefixItems"), fc.nat({ max: 2 })),
  fc.tuple(fc.constant("patternProperties"), fc.constantFrom("a", '"', '],["items"')),
);
const path = fc.constantFrom("#/a", "#/a/b", undefined);
const steps = fc.array(fc.record({ step, path }), { maxLength: 4 });

function slotOf(slots: SharedSlots, taken: { step: readonly unknown[]; path?: string }[]): string {
  return taken.reduce((slot, { step, path }) => slots.after(slot, path, step), OWN_SLOT);
}

describe("SharedSlots", () => {
  it("after gives two places one slot exactly when their steps are the same", async () => {
    await fc.assert(
      fc.property(steps, steps, (left, right) => {
        const slots = new SharedSlots();

        const isSame = slotOf(slots, left as never) === slotOf(slots, right as never);

        const stepsText = (taken: unknown) =>
          JSON.stringify(taken, (_key, value) => (value === undefined ? null : value));
        expect(isSame).toBe(stepsText(left) === stepsText(right));
      }),
    );
  });

  it("after gives a deep place a slot no longer than its number", () => {
    const slots = new SharedSlots();

    const deep = slotOf(slots, Array(1_000).fill({ step: ["items"], path: "#/a" }));

    expect(deep).toBe("1000");
  });
});
