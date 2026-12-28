import { defineConfig } from "vitest/config";
import { createCoverageOptions, LAYER_GLOBS } from "../../vitest.coverage.js";
import { HANG_STOPS } from "../../vitest.limits.js";

export default defineConfig({
  test: {
    environment: "node",
    ...HANG_STOPS,
    clearMocks: true,
    globals: true,
    // recheck counts the steps of its pure JavaScript matcher, the same on every system
    // (test/support/regex-complexity.ts and test/domain/regex-complexity.ts); its native binaries
    // differ by platform.
    env: { RECHECK_SYNC_BACKEND: "pure" },
    coverage: {
      ...createCoverageOptions({ statements: 98, branches: 96, functions: 99, lines: 98 }, LAYER_GLOBS),
      // The CLI's composition root only wires the process; the built CLI is tested end to end
      // (CODING_PRINCIPLES 10.7).
      exclude: ["src/cli/main.ts"],
    },
  },
});
