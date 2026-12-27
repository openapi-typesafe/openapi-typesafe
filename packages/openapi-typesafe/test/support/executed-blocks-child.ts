/**
 * Child process of `executed-blocks.ts`: runs one growth scenario at each size and prints how many
 * blocks of the package's `src` files each run executed, by function, read from V8 precise
 * coverage with exact counts. Node runs this file and the sources by stripping their types; a
 * resolve hook maps the `.js` specifiers of the sources to their `.ts` files.
 */
import { existsSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

/** What the parent asks for: the scenario module, its export, its input and the sizes. */
interface BlockCountRequest {
  readonly module: string;
  readonly scenario: string;
  readonly input?: unknown;
  readonly sizes: readonly number[];
}

/** A growth scenario: runs the real entry point on an input of `size` units. */
type Scenario = (size: number, input: unknown) => unknown;

/** One range of a function in V8 precise coverage (`Profiler.CoverageRange`). */
interface CoverageRange {
  readonly startOffset: number;
  readonly count: number;
}

interface FunctionCoverage {
  readonly functionName: string;
  readonly ranges: readonly CoverageRange[];
}

interface ScriptCoverage {
  readonly url: string;
  readonly functions: readonly FunctionCoverage[];
}

const SOURCE_ROOT = new URL("../../src/", import.meta.url).href;

/** Map a relative `.js` specifier to its `.ts` file where only that exists (the sources' style). */
function resolveSourceFile(specifier: string, parentURL: string | undefined): string | null {
  if (!specifier.startsWith(".") || !specifier.endsWith(".js") || parentURL === undefined) {
    return null;
  }
  const typed = new URL(`${specifier.slice(0, -".js".length)}.ts`, parentURL);
  const isOnlyTyped = !existsSync(new URL(specifier, parentURL)) && existsSync(typed);
  return isOnlyTyped ? typed.href : null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const typed = resolveSourceFile(specifier, context.parentURL);
    return nextResolve(typed ?? specifier, context);
  },
});

/**
 * The blocks of the sources executed since the last read, by function; reading resets the counts.
 * A function is named by its file, its name and where it starts, as arrow functions have no name.
 */
async function takeExecutedBlocks(session: Session): Promise<Record<string, number>> {
  const { result } = (await session.post("Profiler.takePreciseCoverage")) as {
    result: ScriptCoverage[];
  };
  const blocks: Record<string, number> = {};
  for (const script of result.filter(({ url }) => url.startsWith(SOURCE_ROOT))) {
    const file = script.url.slice(SOURCE_ROOT.length);
    for (const { functionName, ranges } of script.functions) {
      const name = `${file} ${functionName}@${ranges[0]?.startOffset ?? 0}`;
      blocks[name] = (blocks[name] ?? 0) + ranges.reduce((sum, range) => sum + range.count, 0);
    }
  }
  return blocks;
}

/** The smallest run, done first and not counted: it reads what the first run of a pass reads. */
const WARM_UP_SIZE = 1;

async function main(request: BlockCountRequest): Promise<void> {
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  const loaded = (await import(pathToFileURL(request.module).href)) as Record<string, Scenario>;
  const run = loaded[request.scenario];
  if (run === undefined) {
    throw new Error(`no scenario ${request.scenario} in ${request.module}`);
  }
  await run(WARM_UP_SIZE, request.input);
  await takeExecutedBlocks(session);
  const counts: Record<string, number>[] = [];
  for (const size of request.sizes) {
    await run(size, request.input);
    counts.push(await takeExecutedBlocks(session));
  }
  process.stdout.write(`${JSON.stringify(counts)}\n`);
}

await main(JSON.parse(process.argv[2] ?? "{}") as BlockCountRequest);
