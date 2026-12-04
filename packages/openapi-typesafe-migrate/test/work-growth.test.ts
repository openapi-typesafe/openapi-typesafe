import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { ALIAS_GROWTH_FAILURES } from "./support/alias-growth-cases.js";
import { GROWTH_CASES } from "./support/growth-cases.js";
import { MAKE_INCLUDE_GROWTH_FAILURES } from "./support/make-include-growth-cases.js";
import { EXPECTED_GROWTH_FAILURES as OPENER_FAILURES } from "./support/opener-growth-cases.js";

/**
 * The work of each growth case (support/growth-cases.ts) at a base size N, 2N and 4N, counted
 * by V8 in a child process (support/work-counts.ts), may grow less than 6 times from N to 4N:
 * linear work gives about 4, work that grows with the square of the size 16. A copy whose cost
 * grows with the square but stays small beside the rest at these sizes is caught by curvature
 * where the bytes are many enough (`isCurved`): (c(4N) - 3 c(2N) + 2 c(N)) / c(4N) is 0 for
 * work a + b N and 6/16 for work that only grows with the square. The child keeps its counters
 * apart from vitest's own coverage. A clock would make the check pass or fail with the load of
 * the machine. These counts are not exactly the same on every run: across five runs the sampled
 * bytes moved by up to 0.3 % and the block counts of the eval case by 0.15 %, so the ratios and
 * the curvature move by less than 0.01, far from the limits.
 */
const run = promisify(execFile);
const LINEAR_GROWTH_LIMIT = 6;
/**
 * The largest curvature of the bytes of an `isCurved` case. The real code gives -0.03 to 0.01
 * there, and the quadratic copies it guards against 0.05 to 0.35.
 */
const CURVATURE_LIMIT = 0.03;
const REGISTER = fileURLToPath(new URL("support/register-typescript-imports.mjs", import.meta.url));
const WORK_COUNTS = fileURLToPath(new URL("support/work-counts.ts", import.meta.url));
const RUN_CASE = fileURLToPath(new URL("support/run-case.ts", import.meta.url));
/** One thread and a fixed seed keep the counts within the variation said above. */
const COUNTING_FLAGS = ["--single-threaded", "--random-seed=1", "--import", REGISTER];
/** A heap of this many megabytes holds the large cases when their memory stays linear. */
const HEAP_LIMIT_MB = 256;
/** A stop for a hung child only: the cases take about a second each. */
const CHILD_TIMEOUT_MS = 120_000;

/** The environment of a child: vitest's own Node options and coverage are left out. */
function childEnvironment(): NodeJS.ProcessEnv {
  const { NODE_OPTIONS: _options, NODE_V8_COVERAGE: _coverage, ...rest } = process.env;
  return rest;
}

interface WorkCount {
  readonly blocks: number;
  readonly bytes: number;
  readonly native: number;
}

/** The curvature of three counts at N, 2N and 4N (see above). */
const curvature = ([small, middle, large]: readonly number[]): number =>
  ((large ?? 0) - 3 * (middle ?? 0) + 2 * (small ?? 0)) / (large ?? 1);

async function countsOf(name: string): Promise<readonly [WorkCount, WorkCount, WorkCount]> {
  const { stdout } = await run(process.execPath, [...COUNTING_FLAGS, WORK_COUNTS, name], {
    env: childEnvironment(),
    timeout: CHILD_TIMEOUT_MS,
  });
  return JSON.parse(stdout) as [WorkCount, WorkCount, WorkCount];
}

/**
 * The growth from N to 4N that marks a reader as square: the square readers that ADR-048 still
 * has to replace measured 10 to 16 (2026-11-29), linear ones about 4.
 */
const SQUARE_GROWTH_THRESHOLD = 9;

/** The growths of blocks, bytes and native work of three counts from N to 4N. */
const growthsOf = ([small, , large]: readonly [WorkCount, WorkCount, WorkCount]) => ({
  blocks: large.blocks / small.blocks,
  bytes: large.bytes / small.bytes,
  native: (large.native + 1) / (small.native + 1),
});

/** Checks that the work of the growth case `name` grows linearly. */
async function expectLinearWork(name: string): Promise<void> {
  const counts = await countsOf(name);

  const growths = growthsOf(counts);
  expect(growths.blocks, "blocks").toBeLessThan(LINEAR_GROWTH_LIMIT);
  expect(growths.bytes, "bytes").toBeLessThan(LINEAR_GROWTH_LIMIT);
  expect(growths.native, "native work").toBeLessThan(LINEAR_GROWTH_LIMIT);
  if (GROWTH_CASES[name]?.isCurved === true) {
    expect(curvature(counts.map(({ bytes }) => bytes))).toBeLessThan(CURVATURE_LIMIT);
  }
}

/** The cases that a step not done yet must make linear, by that step. */
const EXPECTED_GROWTH_FAILURES = {
  ...OPENER_FAILURES,
  ...MAKE_INCLUDE_GROWTH_FAILURES,
  ...ALIAS_GROWTH_FAILURES,
};
const isExpectedFailure = (name: string): boolean => name in EXPECTED_GROWTH_FAILURES;

describe.concurrent("the work of reading project files", () => {
  it.each(Object.keys(GROWTH_CASES).filter((name) => !isExpectedFailure(name)))(
    "the work of %s grows linearly from N to 4N",
    expectLinearWork,
    CHILD_TIMEOUT_MS,
  );

  // A reader that ADR-048 replaces in a later step still does square work on these. Each must
  // stay square until its step switches the front-end; the step then moves it to the linear
  // cases above, as this test fails once the work grows less.
  it.each(Object.entries(EXPECTED_GROWTH_FAILURES))(
    "the work of %s still grows with the square until step %d",
    async (name) => {
      const growths = growthsOf(await countsOf(name));

      expect(Math.max(growths.blocks, growths.bytes, growths.native)).toBeGreaterThan(
        SQUARE_GROWTH_THRESHOLD,
      );
    },
    CHILD_TIMEOUT_MS,
  );

  it.each([
    ["assignments before a generator command", 30_000],
    ["includes of 200 lines each", 150],
  ])(
    "%s at size %d runs in a heap of 256 MB",
    async (name, size) => {
      const flags = [`--max-old-space-size=${HEAP_LIMIT_MB}`, "--import", REGISTER];
      const result = run(process.execPath, [...flags, RUN_CASE, name, String(size)], {
        env: childEnvironment(),
        timeout: CHILD_TIMEOUT_MS,
      });

      await expect(result).resolves.toBeDefined();
    },
    CHILD_TIMEOUT_MS,
  );

  it.each([
    "assignments after a missing -include in a quiet project",
    "assignments before a generator command",
    "assignments to one variable",
    "reads of one variable after each of its assignments",
    "lines without comments",
    "includes after an eval call",
    "includes of 200 lines each",
    "many small included files, placed",
    "generator commands between includes, placed",
    "a chain of includes by a variable",
    "a script whose every line runs the generator",
    "files of a wildcard include whose order depends on the locale",
    "files of a wildcard include with long names",
  ])("the case of %s gives the right result at its base size", async (name) => {
    const found = GROWTH_CASES[name];

    expect(await found?.run(found.base)).toBe(0);
  });

  it.each([
    ["quoted sh -c lines of a Makefile", 1],
    ["quoted sh -c lines of a justfile", 1],
    ["lines with a glued name and a quoted sh -c line", 2],
    ["words after unmatched parentheses on one line", 1],
  ])("the case of %s gives %d steps for each line", async (name, perLine) => {
    const found = GROWTH_CASES[name];

    expect(await found?.run(found.base)).toBe((found?.base ?? 0) * perLine);
  });

  it("the case of one wildcard group reads the group in any order", async () => {
    const found = GROWTH_CASES["files of one wildcard group that read one name"];

    expect(await found?.run(found.base)).toBe(true);
  });
});
