import { defineConfig } from "vitest/config";

/** The work counts of the growth cases; `GROWTH_SHARD=1/4` runs a quarter of them. */
export default defineConfig({
  test: { environment: "node", globals: true, include: ["test/work-growth.test.ts"] },
});
