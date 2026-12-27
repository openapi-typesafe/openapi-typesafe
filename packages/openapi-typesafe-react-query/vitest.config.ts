import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";
import { createCoverageOptions } from "../../vitest.coverage.js";
import { HANG_STOPS } from "../../vitest.limits.js";

export default defineConfig({
  plugins: [react() as unknown as Plugin],
  test: {
    environment: "jsdom",
    ...HANG_STOPS,
    globals: true,
    // Node 25+ exposes its own experimental localStorage and warns when it is not configured.
    // Tests use the jsdom localStorage, so the Node one is turned off.
    execArgv: ["--no-experimental-webstorage"],
    coverage: createCoverageOptions({ statements: 100, branches: 100, functions: 100, lines: 100 }),
  },
});
