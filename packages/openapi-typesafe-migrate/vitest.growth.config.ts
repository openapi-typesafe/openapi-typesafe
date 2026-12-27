import { defineConfig } from "vitest/config";
import { HANG_STOPS } from "../../vitest.limits.js";

/** The work counts of the growth cases; `GROWTH_SHARD=1/4` runs a quarter of them. */
export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    ...HANG_STOPS,
    include: ["test/work-growth.test.ts"],
  },
});
