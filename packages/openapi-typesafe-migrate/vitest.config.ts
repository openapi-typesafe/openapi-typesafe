import { defineConfig } from "vitest/config";
import { createCoverageOptions, LAYER_GLOBS } from "../../vitest.coverage.js";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    // recheck counts the steps of its pure JavaScript matcher, the same on every system
    // (test/support/regex-complexity.ts); its native binaries differ by platform.
    env: { RECHECK_SYNC_BACKEND: "pure" },
    coverage: {
      ...createCoverageOptions({ statements: 95, branches: 90, functions: 95, lines: 95 }, LAYER_GLOBS),
      // The composition root only wires the process; the built CLI is tested end to end
      // (CODING_PRINCIPLES 10.7).
      exclude: ["src/cli/main.ts"],
    },
  },
});
