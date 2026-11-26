import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { clockReads } from "./support/clock-reads.js";

/**
 * The tests of this package check how work grows by counting the blocks it executes
 * (support/executed-blocks.ts) and how a regular expression grows with recheck
 * (support/regex-complexity.ts), never by a clock: a timed test passes or fails with the load of
 * the machine it runs on.
 */
const TEST_FOLDER = fileURLToPath(new URL(".", import.meta.url));
/** The guard and its tests name every clock read on purpose. */
const GUARD_FILES = new Set([
  fileURLToPath(import.meta.url),
  fileURLToPath(new URL("./support/clock-reads.ts", import.meta.url)),
]);
const SCRIPT_RE = /\.[cm]?[jt]sx?$/;

/** The script files under a folder, however deep. */
function scriptsUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return scriptsUnder(path);
    }
    return SCRIPT_RE.test(entry.name) ? [path] : [];
  });
}

const CLOCK_SPELLINGS = [
  "performance.now();",
  'performance["now"]();',
  "const { now } = performance;",
  "globalThis.performance.timeOrigin;",
  'import { performance } from "node:perf_hooks";',
  'const hooks = require("perf_hooks");',
  "new Date().getTime();",
  "Date();",
  "Date.now();",
  'Date["now"]();',
  "process.uptime();",
  "process.hrtime.bigint();",
  "process.cpuUsage();",
  'import { monotonicNow } from "../src/api/default-ports.js";',
];

describe("the tests of the package", () => {
  it("the tests of the package read no clock", () => {
    const scripts = scriptsUnder(TEST_FOLDER).filter((path) => !GUARD_FILES.has(path));

    const reads = scripts.flatMap((path) => clockReads(path, readFileSync(path, "utf8")));

    expect(reads).toEqual([]);
  });

  it.each(CLOCK_SPELLINGS)("clockReads finds the clock read in %s", (text) => {
    expect(clockReads("spelling.ts", text)).not.toHaveLength(0);
  });

  it("clockReads finds no clock read in a fixed time or a comment", () => {
    const text = "// performance.now() is not called\nconst at = Date.UTC(2026, 0, 1);";

    expect(clockReads("fixed.ts", text)).toEqual([]);
  });
});
