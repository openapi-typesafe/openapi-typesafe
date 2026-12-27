import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The tests of this package check how work grows with V8's own counters in a child process
 * (work-growth.test.ts) and how a regular expression grows with recheck
 * (support/regex-complexity.ts), never by a clock: a timed test passes or fails with the load of
 * the machine it runs on.
 */
const TEST_FOLDER = fileURLToPath(new URL(".", import.meta.url));
const THIS_FILE = fileURLToPath(import.meta.url);
const CLOCK_RE = /\b(?:performance\.now|Date\.now|hrtime|cpuUsage)\b/;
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

describe("the tests of the package", () => {
  it("the tests of the package read no clock", () => {
    const timed = scriptsUnder(TEST_FOLDER).filter(
      (path) => path !== THIS_FILE && CLOCK_RE.test(readFileSync(path, "utf8")),
    );

    expect(timed).toEqual([]);
  });
});
