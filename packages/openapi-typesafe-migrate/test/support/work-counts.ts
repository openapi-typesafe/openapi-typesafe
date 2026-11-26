import { Session } from "node:inspector/promises";
import { fileURLToPath } from "node:url";
import { GROWTH_CASES } from "./growth-cases.js";

/**
 * The work of a growth case, counted in a child process that runs it with V8's own counters, so
 * the code cannot skip them: the precise coverage block counts of the package's sources (each
 * function call and each run of a loop body or branch), and the bytes allocated, as V8's sampling
 * heap profiler finds them with the objects that the collector frees counted too. Blocks miss
 * the work inside built-ins (`indexOf`, a `Map` copy, a spread); the bytes see a built-in that
 * copies. work-growth.test.ts starts this file with `--single-threaded` and a fixed random seed,
 * which makes both counts the same on every run.
 *
 * Usage: node <flags> work-counts.ts <case name>. It prints the counts as one JSON line.
 */
const SOURCE_FOLDER = fileURLToPath(new URL("../../src/", import.meta.url));
const GROWTH_FACTOR = 4;
/** The sampling step in bytes: small enough that a case of the base size has many samples. */
const SAMPLING_INTERVAL = 1024;

/** The counts of one run. */
interface WorkCount {
  readonly blocks: number;
  readonly bytes: number;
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
  await session.post("Profiler.takePreciseCoverage");
  await session.post("HeapProfiler.startSampling", {
    samplingInterval: SAMPLING_INTERVAL,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  await run();
  const { profile } = await session.post("HeapProfiler.stopSampling");
  const { result } = await session.post("Profiler.takePreciseCoverage");
  return { blocks: sourceBlocks(result), bytes: sampledBytes(profile.head) };
}

/** The counts of a case at its base size and 4 times it, after a first run that warms it up. */
async function countCase(name: string): Promise<readonly WorkCount[]> {
  const found = GROWTH_CASES[name];
  if (found === undefined) {
    throw new Error(`no growth case named ${name}`);
  }
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("HeapProfiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  await found.run(found.base);
  const small = await countRun(session, () => found.run(found.base));
  const large = await countRun(session, () => found.run(GROWTH_FACTOR * found.base));
  session.disconnect();
  return [small, large];
}

process.stdout.write(`${JSON.stringify(await countCase(process.argv[2] ?? ""))}\n`);
