import { describe, expect, it } from "vitest";
import { decodeGenerationResults, decodeShardDescriptor } from "../../src/application/codecs.ts";
import {
  documentPath,
  generationResultsPath,
  outputPath,
  SHARD_DESCRIPTOR_PATH,
  speedRemeasurementsPath,
} from "../../src/application/layout.ts";
import { generateOutputs } from "../../src/application/use-cases/generate-outputs.ts";
import { selectOptionSets } from "../../src/domain/option-matrix.ts";
import { GenerationStatus } from "../../src/domain/run-result.ts";
import { makeEntry } from "../fakes/corpus-entries.ts";
import { type FakeGeneration, FakeGeneratorRunner } from "../fakes/fake-generator-runner.ts";
import { InMemoryFileStore } from "../fakes/in-memory-file-store.ts";
import { RecordingLogger } from "../fakes/recording-logger.ts";

const ok = makeEntry({ name: "ok" });
const broken = makeEntry({ name: "broken" });
const slow = makeEntry({ name: "slow" });
const missing = makeEntry({ name: "missing" });
const LONG_STDERR = ["Error: bad $ref", "line 2", "line 3", "line 4", "line 5", "line 6"].join(
  "\n",
);

function script(run: { schemaPath: string; flags: readonly string[] }): FakeGeneration {
  if (run.schemaPath.includes(broken.id)) {
    return { kind: "fail", stderr: LONG_STDERR };
  }
  if (run.schemaPath.includes(slow.id)) {
    return { kind: "timeout" };
  }
  return { kind: "output", text: `export interface paths {} // ${run.flags.join(" ")}` };
}

function setUp() {
  const cache = new InMemoryFileStore();
  for (const entry of [ok, broken, slow]) {
    cache.files.set(documentPath(entry), "{}");
  }
  const runner = new FakeGeneratorRunner(cache, script);
  const dependencies = { cache, cacheLister: cache, runner, logger: new RecordingLogger() };
  const options = {
    label: "golden",
    entries: [ok, broken, slow, missing],
    shardWeights: new Map<string, number>(),
    optionSets: selectOptionSets(["default", "enum"]),
    concurrency: 3,
    timeLimits: { fallbackMs: 1_000, minimumMs: 1_000, referenceFactor: 3 },
    referenceDurations: new Map<string, number>(),
    timeoutRetries: 1,
  };
  return { cache, runner, dependencies, options };
}

describe("generateOutputs", () => {
  it("generateOutputs runs every entry with every option set and maps outcomes to statuses", async () => {
    const { dependencies, options } = setUp();

    const results = await generateOutputs(dependencies, options);

    expect(results.map((result) => [result.optionSetId, result.entryId, result.status])).toEqual([
      ["default", ok.id, GenerationStatus.Ok],
      ["default", broken.id, GenerationStatus.Failed],
      ["default", slow.id, GenerationStatus.TimedOut],
      ["default", missing.id, GenerationStatus.Failed],
      ["enum", ok.id, GenerationStatus.Ok],
      ["enum", broken.id, GenerationStatus.Failed],
      ["enum", slow.id, GenerationStatus.TimedOut],
      ["enum", missing.id, GenerationStatus.Failed],
    ]);
  });

  it("generateOutputs stores outputs per option set and passes the flags", async () => {
    const { cache, runner, dependencies, options } = setUp();

    await generateOutputs(dependencies, options);

    expect(cache.files.get(outputPath("golden", "enum", ok.id))).toBe(
      "export interface paths {} // --enum",
    );
    expect(runner.runs.find((run) => run.flags.length > 0)?.timeoutMs).toBe(1_000);
  });

  it("generateOutputs keeps the first five stderr lines and explains missing documents", async () => {
    const { dependencies, options } = setUp();

    const results = await generateOutputs(dependencies, options);

    expect(results[1]?.errorExcerpt).toBe(LONG_STDERR.split("\n").slice(0, 5).join("\n"));
    expect(results[3]?.errorExcerpt).toMatch(/run the fetch command first/);
  });

  it("generateOutputs removes a stale output so a failed run is not reported as ok", async () => {
    const { cache, dependencies, options } = setUp();
    cache.files.set(outputPath("golden", "default", broken.id), "stale");

    await generateOutputs(dependencies, { ...options, entries: [broken] });

    expect(cache.files.has(outputPath("golden", "default", broken.id))).toBe(false);
  });

  it("generateOutputs writes the results file and logs failures as warnings", async () => {
    const { cache, dependencies, options } = setUp();

    const results = await generateOutputs(dependencies, options);

    expect(decodeGenerationResults(cache.files.get(generationResultsPath("golden")) ?? "")).toEqual(
      results,
    );
    const finishedWarnings = dependencies.logger.records.filter(
      (record) => record.event === "generation_finished" && record.level === "warn",
    );
    expect(finishedWarnings).toHaveLength(6);
  });

  it("generateOutputs with a shard runs only that shard's entries and records the shard", async () => {
    const { cache, dependencies, options } = setUp();

    const results = await generateOutputs(dependencies, {
      ...options,
      shard: { index: 2, count: 3 },
    });

    expect(results.map((result) => [result.optionSetId, result.entryId])).toEqual([
      ["default", broken.id],
      ["enum", broken.id],
    ]);
    expect(decodeShardDescriptor(cache.files.get(SHARD_DESCRIPTOR_PATH) ?? "")).toEqual({
      index: 2,
      count: 3,
      entryPositions: { [broken.id]: 1 },
    });
  });

  it("generateOutputs deals the shards out by the measured weights of the entries", async () => {
    const { dependencies, options } = setUp();
    const shardWeights = new Map([
      [ok.id, 1],
      [broken.id, 1],
      [slow.id, 10],
      [missing.id, 1],
    ]);

    const results = await generateOutputs(dependencies, {
      ...options,
      shard: { index: 1, count: 2 },
      shardWeights,
      optionSets: selectOptionSets(["default"]),
    });

    expect(results.map((result) => result.entryId)).toEqual([slow.id]);
  });

  it("generateOutputs removes the re-measurements of its label, and only those", async () => {
    const { cache, dependencies, options } = setUp();
    const stale = [
      speedRemeasurementsPath("golden", "current"),
      speedRemeasurementsPath("fork-base", "golden"),
    ];
    const kept = [
      speedRemeasurementsPath("fork-base", "current"),
      speedRemeasurementsPath("golden-2", "current"),
      generationResultsPath("current"),
    ];
    for (const path of [...stale, ...kept]) {
      cache.files.set(path, "[]\n");
    }

    await generateOutputs(dependencies, options);

    expect([...stale, ...kept].filter((path) => cache.files.has(path))).toEqual(kept);
  });

  it("generateOutputs without a shard removes a shard descriptor of an earlier run", async () => {
    const { cache, dependencies, options } = setUp();
    cache.files.set(SHARD_DESCRIPTOR_PATH, '{"index":1,"count":2}');

    await generateOutputs(dependencies, options);

    expect(cache.files.has(SHARD_DESCRIPTOR_PATH)).toBe(false);
  });
});

describe("generateOutputs time limit", () => {
  /** A cache with the `ok` document and a runner that plays `generations` in order. */
  function setUpSequence(generations: FakeGeneration[]) {
    const cache = new InMemoryFileStore();
    cache.files.set(documentPath(ok), "{}");
    const runner = new FakeGeneratorRunner(cache, () => generations.shift() ?? { kind: "timeout" });
    const logger = new RecordingLogger();
    const options = {
      label: "golden",
      entries: [ok],
      shardWeights: new Map<string, number>(),
      optionSets: selectOptionSets(["default"]),
      concurrency: 1,
      timeLimits: { fallbackMs: 300, minimumMs: 300, referenceFactor: 3 },
      referenceDurations: new Map<string, number>(),
      timeoutRetries: 1,
    };
    return { dependencies: { cache, cacheLister: cache, runner, logger }, runner, logger, options };
  }
  const events = (logger: RecordingLogger) => logger.records.map((record) => record.event);

  it("generateOutputs starts a timed-out run once more and keeps the retry's result", async () => {
    const { dependencies, runner, logger, options } = setUpSequence([
      { kind: "timeout" },
      { kind: "output", text: "export interface paths {}" },
    ]);

    const results = await generateOutputs(dependencies, options);

    expect(results.map((result) => result.status)).toEqual([GenerationStatus.Ok]);
    expect(runner.runs).toHaveLength(2);
    expect(events(logger)).toContain("generation_timeout_retried");
  });

  it("generateOutputs runs a case that finishes in time only once", async () => {
    const { dependencies, runner, options } = setUpSequence([
      { kind: "output", text: "export interface paths {}" },
    ]);

    await generateOutputs(dependencies, options);

    expect(runner.runs).toHaveLength(1);
  });

  it("generateOutputs with a run that times out on every retry reports timed-out", async () => {
    const { dependencies, runner, options } = setUpSequence([]);

    const results = await generateOutputs(dependencies, options);

    expect(results.map((result) => result.status)).toEqual([GenerationStatus.TimedOut]);
    expect(runner.runs).toHaveLength(2);
  });

  it("generateOutputs without retries runs a timed-out case once", async () => {
    const { dependencies, runner, options } = setUpSequence([]);

    await generateOutputs(dependencies, { ...options, timeoutRetries: 0 });

    expect(runner.runs).toHaveLength(1);
  });

  it("generateOutputs warns about a run above two thirds of the time limit", async () => {
    const { dependencies, logger, options } = setUpSequence([
      { kind: "output", text: "export interface paths {}", durationMs: 201 },
    ]);

    await generateOutputs(dependencies, options);

    const warning = logger.records.find((record) => record.event === "generation_near_timeout");
    expect(warning).toMatchObject({ level: "warn", fields: { durationMs: 201, timeLimitMs: 300 } });
  });

  it("generateOutputs limits a case with a reference run to the factor times its duration", async () => {
    const { dependencies, runner, options } = setUpSequence([]);
    const referenceDurations = new Map([[`default/${ok.id}`, 1_000]]);

    const results = await generateOutputs(dependencies, { ...options, referenceDurations });

    expect(runner.runs.map((run) => run.timeoutMs)).toEqual([3_000, 3_000]);
    expect(results.map((r) => [r.timeLimitMs, r.attemptCount])).toEqual([[3_000, 2]]);
  });

  it("generateOutputs records one attempt for a run that finishes in time", async () => {
    const { dependencies, options } = setUpSequence([
      { kind: "output", text: "export interface paths {}" },
    ]);

    const results = await generateOutputs(dependencies, options);

    expect(results.map((r) => [r.timeLimitMs, r.attemptCount])).toEqual([[300, 1]]);
  });

  it("generateOutputs records no attempt for a case without a document", async () => {
    const { dependencies, options } = setUpSequence([]);

    const results = await generateOutputs(dependencies, { ...options, entries: [missing] });

    expect(results.map((r) => r.attemptCount)).toEqual([0]);
  });

  it("generateOutputs does not warn about a run within two thirds of the time limit", async () => {
    const { dependencies, logger, options } = setUpSequence([
      { kind: "output", text: "export interface paths {}", durationMs: 200 },
    ]);

    await generateOutputs(dependencies, options);

    expect(events(logger)).not.toContain("generation_near_timeout");
  });
});
