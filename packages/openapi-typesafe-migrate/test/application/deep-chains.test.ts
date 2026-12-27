import { describe, expect, it } from "vitest";
import { DEEP_CHAIN_GROWTH_CASES, DEEP_CHAIN_LINKS } from "../support/deep-chain-growth-cases.js";

/**
 * Every walk along a chain (functions, sourced functions, GitLab and Compose `extends`, make
 * references, nested scopes) keeps its links on an explicit stack (ADR-048, the stack fix after
 * round 19): a chain of 8000 links is read on the default call stack, where the recursive walks
 * overflowed at a few thousand.
 */
describe("migrateProject on chains of 8000 links", () => {
  it.each(Object.keys(DEEP_CHAIN_GROWTH_CASES))(
    "migrateProject reads %s without a stack overflow",
    async (name) => {
      const steps = await DEEP_CHAIN_GROWTH_CASES[name]?.run(DEEP_CHAIN_LINKS);

      expect(steps).toBeGreaterThanOrEqual(0);
    },
  );
});
