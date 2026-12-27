import { describe, expect, it } from "vitest";
import { longHeadRefRun, longLeadingRefRun } from "./paths.js";
import { slicedCodeUnits } from "./sliced-text.js";

/**
 * A `$ref` into a template path with a long first segment. The signatures a key reads are found
 * by its segments (`template-trie.ts`); reading the key once is linear in its length, but a
 * lookup of each prefix copies text that grows with the square of it, which the block counter
 * does not see (`sliced-text.ts`).
 */

/** The letters of the shorter key; the other has twice as many. */
const KEY_LENGTH = 10_000;
/** Linear copying doubles with the key; copying every prefix grows four times. */
const LINEAR_SLICE_GROWTH_LIMIT = 3;

describe("long template keys", () => {
  it("openapiTS of a $ref into a long first segment copies text linear in it", async () => {
    const short = await slicedCodeUnits(() => longHeadRefRun(KEY_LENGTH));
    const long = await slicedCodeUnits(() => longHeadRefRun(2 * KEY_LENGTH));

    expect(long / short).toBeLessThan(LINEAR_SLICE_GROWTH_LIMIT);
  });

  // The text of a segment before its placeholder is read one character a step.
  it("openapiTS of a $ref into a long text before a placeholder copies linear text", async () => {
    const short = await slicedCodeUnits(() => longLeadingRefRun(KEY_LENGTH));
    const long = await slicedCodeUnits(() => longLeadingRefRun(2 * KEY_LENGTH));

    expect(long / short).toBeLessThan(LINEAR_SLICE_GROWTH_LIMIT);
  });
});
