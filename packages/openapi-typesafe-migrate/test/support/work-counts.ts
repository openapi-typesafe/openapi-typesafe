import { Session } from "node:inspector/promises";
import { fileURLToPath } from "node:url";
import { GROWTH_CASES } from "./growth-cases.js";
import { nativeWorkUnits } from "./native-work.js";

/**
 * The work of a growth case, counted in a child process that runs it with V8's own counters, so
 * the code cannot skip them: the precise coverage block counts of the package's sources (each
 * function call and each run of a loop body or branch), and the bytes allocated, as V8's sampling
 * heap profiler finds them with the objects that the collector frees counted too, and the work
 * inside built-ins that blocks miss (`indexOf`, `slice`, a regular expression; native-work.ts).
 * The bytes see a built-in that copies. work-growth.test.ts starts this file with `--single-threaded` and a fixed random seed:
 * the block counts then repeat except where V8 compiles in another order (the eval case moved by
 * 0.15 % across five runs), and the sampled bytes move by up to 0.3 %.
 *
 * Usage: node <flags> work-counts.ts <case name> [base size]. It prints the counts at the base
 * size, twice it and 4 times it as one JSON line.
 */
const SOURCE_FOLDER = fileURLToPath(new URL("../../src/", import.meta.url));
/** The sizes counted, as multiples of the base size. */
const SIZE_FACTORS = [1, 2, 4];
/** The sampling step in bytes: small enough that a case of the base size has many samples. */
const SAMPLING_INTERVAL = 1024;

/** The counts of one run. */
interface WorkCount {
  readonly blocks: number;
  readonly bytes: number;
  /** The work inside built-ins (native-work.ts), counted in a run of its own. */
  readonly native: number;
}

interface CoverageRange {
  readonly count: number;
}
interface ScriptCoverage {
  readonly url: string;
  readonly functions: readonly { readonly ranges: readonly CoverageRange[] }[];
}
interface SamplingNode {
  readonly selfSize: number;
  readonly children: readonly SamplingNode[];
}

/** The block counts of the package's sources in a coverage result. */
const sourceBlocks = (scripts: readonly ScriptCoverage[]): number =>
  scripts
    .filter(({ url }) => url.startsWith("file:") && fileURLToPath(url).startsWith(SOURCE_FOLDER))
    .flatMap(({ functions }) => functions.flatMap(({ ranges }) => ranges))
    .reduce((sum, { count }) => sum + count, 0);

/** The bytes of a sampling profile. */
const sampledBytes = (node: SamplingNode): number =>
  node.children.reduce((sum, child) => sum + sampledBytes(child), node.selfSize);

/** The counts of one run of `run`, with the counters started from zero. */
async function countRun(session: Session, run: () => unknown): Promise<WorkCount> {
  // The counting methods slow the run and allocate, so they count a run of their own.
  const native = await nativeWorkUnits(run);
  await session.post("Profiler.takePreciseCoverage");
  await session.post("HeapProfiler.startSampling", {
    samplingInterval: SAMPLING_INTERVAL,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  await run();
  const { profile } = await session.post("HeapProfiler.stopSampling");
  const { result } = await session.post("Profiler.takePreciseCoverage");
  return { blocks: sourceBlocks(result), bytes: sampledBytes(profile.head), native };
}

/** The counts of a case at each of `SIZE_FACTORS` times a base, after a first run that warms it up. */
async function countCase(name: string, base?: number): Promise<readonly WorkCount[]> {
  const found = GROWTH_CASES[name];
  if (found === undefined) {
    throw new Error(`no growth case named ${name}`);
  }
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("HeapProfiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  const size = base ?? found.base;
  await found.run(size);
  const counts: WorkCount[] = [];
  for (const factor of SIZE_FACTORS) {
    counts.push(await countRun(session, () => found.run(factor * size)));
  }
  session.disconnect();
  return counts;
}

const [name = "", base] = process.argv.slice(2);
const counts = await countCase(name, base === undefined ? undefined : Number(base));
process.stdout.write(`${JSON.stringify(counts)}\n`);
