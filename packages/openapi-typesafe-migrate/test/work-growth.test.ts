import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { GROWTH_CASES } from "./support/growth-cases.js";

/**
 * The work of each growth case (support/growth-cases.ts) at a base size and 4 times it, counted
 * by V8 in a child process (support/work-counts.ts), may grow less than 6 times: linear work
 * gives about 4, work that grows with the square of the size 16. The child keeps its counters
 * apart from vitest's own coverage. A clock would make the check pass or fail with the load of
 * the machine; these counts are the same on every run.
 */
const run = promisify(execFile);
const LINEAR_GROWTH_LIMIT = 6;
const REGISTER = fileURLToPath(new URL("support/register-typescript-imports.mjs", import.meta.url));
const WORK_COUNTS = fileURLToPath(new URL("support/work-counts.ts", import.meta.url));
const RUN_CASE = fileURLToPath(new URL("support/run-case.ts", import.meta.url));
/** One thread and a fixed seed make the block counts and the sampled bytes repeat exactly. */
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
}

async function countsOf(name: string): Promise<readonly [WorkCount, WorkCount]> {
  const { stdout } = await run(process.execPath, [...COUNTING_FLAGS, WORK_COUNTS, name], {
    env: childEnvironment(),
    timeout: CHILD_TIMEOUT_MS,
  });
  return JSON.parse(stdout) as [WorkCount, WorkCount];
}

describe.concurrent("the work of reading project files", () => {
  it.each(Object.keys(GROWTH_CASES))(
    "the work of %s grows linearly from N to 4N",
    async (name) => {
      const [small, large] = await countsOf(name);

      expect(large.blocks / small.blocks).toBeLessThan(LINEAR_GROWTH_LIMIT);
      expect(large.bytes / small.bytes).toBeLessThan(LINEAR_GROWTH_LIMIT);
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
    "lines without comments",
    "includes after an eval call",
    "includes of 200 lines each",
    "many small included files, placed",
    "generator commands between includes, placed",
    "a chain of includes by a variable",
    "a script whose every line runs the generator",
  ])("the case of %s gives the right result at its base size", async (name) => {
    const found = GROWTH_CASES[name];

    expect(await found?.run(found.base)).toBe(0);
  });
});
