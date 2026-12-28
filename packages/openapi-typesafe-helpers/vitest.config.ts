import { defineConfig } from "vitest/config";
import { HANG_STOPS } from "../../vitest.limits.js";

export default defineConfig({
  test: { environment: "node", ...HANG_STOPS },
});
