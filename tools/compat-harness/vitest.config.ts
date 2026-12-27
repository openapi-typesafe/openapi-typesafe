import { defineConfig } from "vitest/config";
import { createCoverageOptions, LAYER_GLOBS } from "../../vitest.coverage.ts";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // A stop for a hung test only: tests that start the harness in a child process took more than
    // the default 5 s on a busy CI machine.
    testTimeout: 60_000,
    coverage: {
      ...createCoverageOptions(
        { statements: 99, branches: 95, functions: 100, lines: 99 },
        LAYER_GLOBS,
      ),
      exclude: ["src/cli/**"],
    },
  },
});
