import { describe, expect, it } from "vitest";
import {
  DeferredParts,
  isKnownEmpty,
  NO_BASE_SCHEMAS,
  partsOf,
} from "../../../../src/application/transform/schema/base-parts.js";
import { baseSchemasAt } from "../../../../src/application/transform/schema/base-steps.js";
import type { BaseSchema } from "../../../../src/application/transform/schema/base-types.js";

/**
 * The lists of `allOf` bases (`base-parts.ts`): a deferred list stays unread until a place needs
 * its parts, and a known empty list stays the shared empty one, so joins drop it.
 */

const baseAt = (pointer: string | null): BaseSchema => ({
  pointer,
  node: {},
  inline: null,
  omitted: [],
  isInNullable: false,
  variant: null,
  holder: null,
  isAlternative: false,
});

/** A context no read may touch: every key is a getter that fails. */
const UNREAD_CONTEXT = new Proxy(
  {},
  {
    get: () => {
      throw new Error("the context was read");
    },
  },
) as never;

describe("isKnownEmpty", () => {
  it("isKnownEmpty of a deferred list leaves it unread", () => {
    const deferred = new DeferredParts(() => {
      throw new Error("the list was read");
    }, false);

    expect(isKnownEmpty(deferred)).toBe(false);
  });

  it("isKnownEmpty of a list with no parts is true", () => {
    expect(isKnownEmpty({ items: [], hasInline: false })).toBe(true);
  });
});

describe("partsOf", () => {
  it("partsOf with isInlineOnly keeps only the inline bases", () => {
    const inline = baseAt(null);
    const parts = { items: [baseAt("#/components/schemas/Pet"), inline], hasInline: true };

    expect(partsOf(parts, true)).toEqual([inline]);
  });

  it("partsOf without isInlineOnly keeps every base in order", () => {
    const pet = baseAt("#/components/schemas/Pet");
    const inline = baseAt(null);

    expect(partsOf({ items: [pet, inline], hasInline: true }, false)).toEqual([pet, inline]);
  });
});

describe("baseSchemasAt", () => {
  it("baseSchemasAt below no bases is the shared empty list", () => {
    expect(baseSchemasAt(NO_BASE_SCHEMAS, ["properties", "mode"], UNREAD_CONTEXT)).toBe(
      NO_BASE_SCHEMAS,
    );
  });
});
