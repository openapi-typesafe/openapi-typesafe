import { defineConfig } from "vitest/config";
import { createCoverageOptions } from "../../vitest.coverage.js";
import { HANG_STOPS } from "../../vitest.limits.js";

export default defineConfig({
  test: {
    environment: "node",
    ...HANG_STOPS,
    globals: true,
    typecheck: {
      enabled: true,
      tsconfig: "./tsconfig.json",
    },
    restoreMocks: true,
    coverage: createCoverageOptions({ statements: 100, branches: 97, functions: 100, lines: 100 }),
  },
});
