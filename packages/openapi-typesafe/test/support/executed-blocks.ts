import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/**
 * How much work a run does, as the number of blocks of the package's `src` files it executes,
 * read from V8 precise coverage with exact counts (`executed-blocks-child.ts`). Every executed
 * function, branch and loop turn of the sources counts, so no loop of the sources can leave
 * itself out, and a count is the same on a busy machine. Work inside a native built-in
 * (`JSON.stringify`, `Array.prototype.includes`, a regular expression) is not a block of the
 * sources and is not counted; regular expressions have their own guard (regex-complexity.ts).
 * The count runs in a child process: vitest's own coverage uses the same V8 counters.
 */

/** The input sizes a growth check compares: N, 2N and 4N. */
export const GROWTH_FACTOR = 4;
const MIDDLE_FACTOR = 2;
/**
 * The most the executed blocks may grow from N to 4N where the work is linear. Linear work grows
 * 4 times and work that grows with the square 16 times; the room above 4 is for a logarithm
 * (a binary search, a sort) and for the warm-up a first run of a size leaves out.
 */
export const LINEAR_GROWTH_LIMIT = 6;
/**
 * The most they may grow where ADR-021 states the work grows with the square of the size. The
 * square is 16 at four times the size, a cube 64, and an exponential read far more.
 */
export const SQUARE_GROWTH_LIMIT = 20;
/**
 * The most curvature linear work may have (`BlockGrowth.curvature`). The counts are exact, so
 * linear work `a·n + b` has none at all, and the longer names of a larger document leave under
 * 0.001. A square term has 0.4 times its share of the growth, so this flags one that does 2.5% of
 * the work from N to 4N: a scan of every component per component in a document of 250
 * operations has 0.04, while its 4N / N ratio is still 4.3, under LINEAR_GROWTH_LIMIT.
 */
export const LINEAR_CURVATURE_LIMIT = 0.01;

const CHILD = fileURLToPath(new URL("./executed-blocks-child.ts", import.meta.url));
/**
 * The child runs without the optimizing compilers: optimized code that inlines a function drops
 * that function's counts, and when it is optimized depends on background threads, so the counts
 * changed from run to run. The interpreter and the baseline compiler count every block exactly.
 */
const EXACT_COUNT_FLAGS = ["--no-opt", "--no-maglev"];
/** Room for the counts a child prints: one per function of the sources at each size. */
const MAX_CHILD_OUTPUT_BYTES = 16 * 1024 * 1024;

const runFile = promisify(execFile);

/**
 * A growth scenario: a function `name` of the module at `module` that runs the real entry point
 * on an input of a size, given `input` (JSON) as its second argument.
 */
export interface GrowthScenario {
  readonly module: URL;
  readonly name: string;
  readonly input?: unknown;
}

/**
 * How the executed blocks grow from N over 2N to 4N. `ratio` is the blocks at 4N over those at N.
 * `curvature` is `(g(4N) - 3·g(2N) + 2·g(N)) / (g(4N) - g(N))`: 0 for `a·n + b`, 0.4 for `c·n²`.
 */
export interface BlockGrowth {
  readonly ratio: number;
  readonly curvature: number;
}

/** The executed blocks of one run, by function of the sources. */
type FunctionBlocks = Readonly<Record<string, number>>;

/**
 * The executed blocks of a scenario at each size by function, each run counted on its own. The
 * test's `signal` ends the child when the test times out, so a hung count does not run on.
 */
async function functionBlocks(
  scenario: GrowthScenario,
  sizes: readonly number[],
  signal?: AbortSignal,
): Promise<FunctionBlocks[]> {
  const { name, input } = scenario;
  const module = fileURLToPath(scenario.module);
  const request = JSON.stringify({ module, scenario: name, input, sizes });
  const { stdout } = await runFile(process.execPath, [...EXACT_COUNT_FLAGS, CHILD, request], {
    maxBuffer: MAX_CHILD_OUTPUT_BYTES,
    signal,
  });
  return JSON.parse(stdout) as FunctionBlocks[];
}

function totalOf(blocks: FunctionBlocks): number {
  return Object.values(blocks).reduce((sum, count) => sum + count, 0);
}

/** The executed blocks of a scenario at each size, each run counted on its own. */
export async function executedBlocks(
  scenario: GrowthScenario,
  sizes: readonly number[],
  signal?: AbortSignal,
): Promise<number[]> {
  return (await functionBlocks(scenario, sizes, signal)).map(totalOf);
}

/**
 * The functions whose own blocks grow faster than linearly, each with its curvature: its second
 * difference `f(4N) - 3·f(2N) + 2·f(N)` over the growth of all blocks from N to 4N, the share of
 * the curvature of the whole run (`BlockGrowth.curvature`) it makes. A function that does a
 * square amount of work shows here although the whole run, larger, still passes.
 */
export async function superlinearFunctions(
  scenario: GrowthScenario,
  size: number,
  signal?: AbortSignal,
): Promise<string[]> {
  const sizes = [size, size * MIDDLE_FACTOR, size * GROWTH_FACTOR];
  const [single = {}, double = {}, quadruple = {}] = await functionBlocks(scenario, sizes, signal);
  const span = Math.max(totalOf(quadruple) - totalOf(single), 1);
  return Object.entries(quadruple).flatMap(([name, count]) => {
    const curvature = (count - 3 * (double[name] ?? 0) + 2 * (single[name] ?? 0)) / span;
    return curvature >= LINEAR_CURVATURE_LIMIT ? [`${name} curvature ${curvature}`] : [];
  });
}

/** How the blocks a scenario executes grow from `size` to four times it (`BlockGrowth`). */
export async function blockGrowth(scenario: GrowthScenario, size: number, signal?: AbortSignal): Promise<BlockGrowth> {
  const sizes = [size, size * MIDDLE_FACTOR, size * GROWTH_FACTOR];
  const [single = 0, double = 0, quadruple = 0] = await executedBlocks(scenario, sizes, signal);
  const span = Math.max(quadruple - single, 1);
  return {
    ratio: quadruple / Math.max(single, 1),
    curvature: (quadruple - 3 * double + 2 * single) / span,
  };
}

/** Why a growth is not linear: each bound it passes; none for linear work. */
export function superlinearSigns(growth: BlockGrowth): string[] {
  const signs: string[] = [];
  if (growth.ratio >= LINEAR_GROWTH_LIMIT) {
    signs.push(`4N / N ratio ${growth.ratio} >= ${LINEAR_GROWTH_LIMIT}`);
  }
  if (growth.curvature >= LINEAR_CURVATURE_LIMIT) {
    signs.push(`curvature ${growth.curvature} >= ${LINEAR_CURVATURE_LIMIT}`);
  }
  return signs;
}
