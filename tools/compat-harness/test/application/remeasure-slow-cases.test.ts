import { describe, expect, it } from "vitest";
import { decodeSpeedRemeasurements, encodeJson } from "../../src/application/codecs.ts";
import {
  documentPath,
  generationResultsPath,
  remeasuredOutputPath,
  speedRemeasurementsPath,
} from "../../src/application/layout.ts";
import type {
  GeneratorRun,
  GeneratorRunner,
  GeneratorRunOutcome,
} from "../../src/application/ports.ts";
import { remeasureSlowCases } from "../../src/application/use-cases/remeasure-slow-cases.ts";
import type { CorpusEntry } from "../../src/domain/corpus-entry.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";
import type { GeneratorOptionSet } from "../../src/domain/option-matrix.ts";
import { type GenerationResult, GenerationStatus } from "../../src/domain/run-result.ts";
import { makeEntry } from "../fakes/corpus-entries.ts";
import { InMemoryFileStore } from "../fakes/in-memory-file-store.ts";
import { RecordingLogger } from "../fakes/recording-logger.ts";

const LABELS = { goldenLabel: "fork-base", candidateLabel: "current" };
const ENUM: GeneratorOptionSet = { id: "enum", flags: ["--enum"] };
const GOLDEN_LIMIT_MS = 240_000;
const CANDIDATE_LIMIT_MS = 90_000;
const slow = makeEntry({ name: "slow" });
const fine = makeEntry({ name: "fine" });
const short = makeEntry({ name: "short" });
const alone = makeEntry({ name: "alone" });
const ENTRIES = [slow, fine, short, alone];

const ok = (durationMs: number): GeneratorRunOutcome => ({
  exitCode: 0,
  isTimedOut: false,
  stderr: "",
  durationMs,
});

/**
 * A generator whose outcome per corpus entry is scripted. It writes the output file, as a real run
 * does, and records each start and end in a log shared by both generators.
 */
class ScriptedRunner implements GeneratorRunner {
  readonly runs: GeneratorRun[] = [];
  readonly #script: RunnerScript;

  constructor(script: RunnerScript) {
    this.#script = script;
  }

  async run(run: GeneratorRun): Promise<GeneratorRunOutcome> {
    const { name, cache, log, outcomes } = this.#script;
    this.runs.push(run);
    const entry = ENTRIES.find((candidate) => run.schemaPath.includes(candidate.id));
    log.push(`${name} start ${entry?.name}`);
    await cache.writeText(InMemoryFileStore.toRelative(run.outputPath), "x");
    log.push(`${name} end ${entry?.name}`);
    return outcomes[entry?.name ?? ""] ?? ok(1);
  }
}

interface RunnerScript {
  readonly name: string;
  readonly cache: InMemoryFileStore;
  readonly log: string[];
  readonly outcomes: Outcomes;
}

function result(entry: CorpusEntry, durationMs: number, timeLimitMs: number): GenerationResult {
  return {
    entryId: entry.id,
    optionSetId: ENUM.id,
    status: GenerationStatus.Ok,
    durationMs,
    timeLimitMs,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

/** `slow` is too slow; `fine` and `short` are not; `alone` has no candidate run. */
/** Outcomes of the second runs by corpus entry name; a run not listed succeeds in 1 ms. */
type Outcomes = Readonly<Record<string, GeneratorRunOutcome>>;

function setUp(outcomes: { readonly golden?: Outcomes; readonly candidate?: Outcomes }) {
  const cache = new InMemoryFileStore();
  const golden = [
    result(slow, 10_000, GOLDEN_LIMIT_MS),
    result(fine, 10_000, GOLDEN_LIMIT_MS),
    result(short, 1_000, GOLDEN_LIMIT_MS),
    result(alone, 10_000, GOLDEN_LIMIT_MS),
  ];
  const candidate = [
    result(slow, 20_001, CANDIDATE_LIMIT_MS),
    result(fine, 20_000, CANDIDATE_LIMIT_MS),
    result(short, 9_000, CANDIDATE_LIMIT_MS),
  ];
  cache.files.set(generationResultsPath(LABELS.goldenLabel), encodeJson(golden));
  cache.files.set(generationResultsPath(LABELS.candidateLabel), encodeJson(candidate));
  const log: string[] = [];
  const goldenRunner = new ScriptedRunner({
    name: "golden",
    cache,
    log,
    outcomes: outcomes.golden ?? {},
  });
  const candidateRunner = new ScriptedRunner({
    name: "candidate",
    cache,
    log,
    outcomes: outcomes.candidate ?? {},
  });
  const logger = new RecordingLogger();
  return { cache, log, goldenRunner, candidateRunner, logger };
}

const OPTIONS = { ...LABELS, entries: ENTRIES, optionSets: [ENUM] };

describe("remeasureSlowCases", () => {
  it("remeasureSlowCases runs only a too-slow case, golden then candidate, and stores both", async () => {
    const dependencies = setUp({ golden: { slow: ok(11_000) }, candidate: { slow: ok(12_000) } });

    const remeasurements = await remeasureSlowCases(dependencies, OPTIONS);

    const measured = { entryId: slow.id, optionSetId: ENUM.id, goldenMs: 11_000 };
    expect(remeasurements).toEqual([{ ...measured, candidateMs: 12_000 }]);
    expect(dependencies.log).toEqual([
      "golden start slow",
      "golden end slow",
      "candidate start slow",
      "candidate end slow",
    ]);
    const stored = dependencies.cache.files.get(speedRemeasurementsPath("fork-base", "current"));
    expect(decodeSpeedRemeasurements(stored ?? "")).toEqual(remeasurements);
    expect(dependencies.logger.records).toContainEqual({
      level: "info",
      event: "speed_remeasured",
      fields: { ...measured, candidateMs: 12_000 },
    });
  });

  it("remeasureSlowCases runs each generator on the document with the case's flags and limit", async () => {
    const dependencies = setUp({});

    await remeasureSlowCases(dependencies, OPTIONS);

    const { cache, goldenRunner, candidateRunner } = dependencies;
    const run = (label: string, timeoutMs: number) => ({
      schemaPath: cache.resolve(documentPath(slow)),
      outputPath: cache.resolve(remeasuredOutputPath(label, ENUM.id, slow.id)),
      flags: ["--enum"],
      timeoutMs,
    });
    expect(goldenRunner.runs).toEqual([run("fork-base", GOLDEN_LIMIT_MS)]);
    expect(candidateRunner.runs).toEqual([run("current", CANDIDATE_LIMIT_MS)]);
  });

  it("remeasureSlowCases removes the outputs of the second runs", async () => {
    const dependencies = setUp({});

    await remeasureSlowCases(dependencies, OPTIONS);

    const paths = [...dependencies.cache.files.keys()];
    expect(paths.filter((path) => path.startsWith("remeasure/"))).toEqual([]);
  });

  it.each([
    ["a timed-out candidate run", {}, { slow: { ...ok(5), isTimedOut: true } }, 11_000, null],
    ["a failed golden run", { slow: { ...ok(7), exitCode: 1 } }, {}, null, 1],
  ])(
    "remeasureSlowCases with %s stores nothing for the case and warns",
    async (_name, golden, candidate, goldenMs, candidateMs) => {
      const dependencies = setUp({ golden: { slow: ok(11_000), ...golden }, candidate });

      const remeasurements = await remeasureSlowCases(dependencies, OPTIONS);

      expect(remeasurements).toEqual([]);
      const stored = dependencies.cache.files.get(speedRemeasurementsPath("fork-base", "current"));
      expect(stored === undefined ? undefined : decodeSpeedRemeasurements(stored)).toEqual([]);
      expect(dependencies.logger.records).toEqual([
        {
          level: "warn",
          event: "speed_remeasurement_failed",
          fields: { entryId: slow.id, optionSetId: ENUM.id, goldenMs, candidateMs },
        },
      ]);
    },
  );

  it.each([
    ["the manifest", { entries: [fine, short, alone] }],
    ["the matrix", { optionSets: [{ id: "default", flags: [] }] }],
  ])("remeasureSlowCases fails on a too-slow case missing from %s", async (_name, missing) => {
    const dependencies = setUp({});

    const remeasuring = remeasureSlowCases(dependencies, { ...OPTIONS, ...missing });

    await expect(remeasuring).rejects.toMatchObject({ code: HarnessErrorCode.StoredFileInvalid });
  });
});
