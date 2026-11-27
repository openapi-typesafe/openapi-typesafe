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
  'const p = Reflect.get(globalThis, "performance"); p.now();',
  'import { performance } from "node:perf_hooks";',
  'const hooks = require("perf_hooks");',
  'const { performance: p } = await import("node:perf_hooks");',
  "new Date().getTime();",
  "new (Date)();",
  "new globalThis.Date();",
  "const t = +new Date;",
  "Date();",
  "Date.now();",
  'Date["now"]();',
  "globalThis.Date.now();",
  'globalThis["Date"].now();',
  "const D = Date; D.now();",
  "const clocks = { at: Date };",
  "Date.parse();",
  "Date.parse(new Date().toISOString());",
  "Date.UTC.call(null);",
  "process.uptime();",
  'import { uptime } from "node:os"; uptime();',
  "process.hrtime.bigint();",
  "process.cpuUsage();",
  "Temporal.Now.instant();",
  "new Intl.DateTimeFormat().format();",
  'console.time("run"); console.timeEnd("run");',
  'import { monotonicNow } from "../src/api/default-ports.js";',
  "const t = process.resourceUsage().userCPUTime;",
  'import os from "node:os"; const t = os.cpus()[0].times.user;',
  'const t = new Event("x").timeStamp;',
  'import { statSync } from "node:fs"; const t = statSync("f").mtimeMs;',
  'const { mtime } = await stat("f");',
];

/** Spellings that compute a fixed time, or name `Date` where nothing is read. */
const FIXED_TIMES = [
  "const at = Date.UTC(2026, 0, 1);",
  'const at = Date.parse("2026-01-01T00:00:00Z");',
  "let at: Date | undefined;",
  "const row = { Date: 1 };",
  'const type = ts.factory.createTypeReferenceNode("Date");',
  "// performance.now() is not called",
];

const TIMER_RACES = [
  'import { setTimeout } from "node:timers/promises"; await Promise.race([run(), setTimeout(100)]);',
  "await new Promise((resolve) => setTimeout(resolve, 100));",
  "setInterval(check, 10);",
  'const timers = require("timers");',
  "await run(AbortSignal.timeout(1000));",
  'const { timeout } = globalThis["AbortSignal"]; timeout(10);',
  "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);",
];

/** Whether a test file checks growth: those must not race a run against a timer either. */
const isGrowthCheck = (path: string, text: string) =>
  path.includes(`${join("test", "growth")}`) || text.includes("support/executed-blocks");

describe("the tests of the package", () => {
  it("the tests of the package read no clock, and the growth checks start no timer", () => {
    const scripts = scriptsUnder(TEST_FOLDER).filter((path) => !GUARD_FILES.has(path));

    const reads = scripts.flatMap((path) => {
      const text = readFileSync(path, "utf8");
      return clockReads(path, text, { isGrowthCheck: isGrowthCheck(path, text) });
    });

    expect(reads).toEqual([]);
  });

  it.each(CLOCK_SPELLINGS)("clockReads finds the clock read in %s", (text) => {
    expect(clockReads("spelling.ts", text)).not.toHaveLength(0);
  });

  it.each(FIXED_TIMES)("clockReads finds no clock read in %s", (text) => {
    expect(clockReads("fixed.ts", text)).toEqual([]);
  });

  it.each(TIMER_RACES)("clockReads of a growth check finds the timer in %s", (text) => {
    expect(clockReads("race.ts", text, { isGrowthCheck: true })).not.toHaveLength(0);
  });

  it("clockReads of a growth check allows AbortSignal as the type of a signal", () => {
    const text = "const run = (signal: AbortSignal) => signal;";

    expect(clockReads("growth.ts", text, { isGrowthCheck: true })).toEqual([]);
  });

  it("clockReads of another test allows a timer", () => {
    expect(clockReads("server.ts", "setTimeout(close, 10);")).toEqual([]);
  });
});
