import { describe, expect, it } from "vitest";
import { caseSpeed, readSpeedRemeasurements } from "../../src/application/case-speed.ts";
import { decodeSpeedRemeasurements, encodeJson } from "../../src/application/codecs.ts";
import {
  documentPath,
  generationResultsPath,
  REMEASURE_DIRECTORY,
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
import { extractErrorExcerpt } from "../../src/domain/error-excerpt.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";
import { GenerationSpeed, RemeasureSkipReason } from "../../src/domain/generation-speed.ts";
import type { GeneratorOptionSet } from "../../src/domain/option-matrix.ts";
import { type GenerationResult, GenerationStatus } from "../../src/domain/run-result.ts";
import { makeEntry } from "../fakes/corpus-entries.ts";
import { InMemoryFileStore } from "../fakes/in-memory-file-store.ts";
import { RecordingDirectoryEraser } from "../fakes/recording-directory-eraser.ts";
import { RecordingLogger } from "../fakes/recording-logger.ts";

const LABELS = { goldenLabel: "fork-base", candidateLabel: "current" };
const DEFAULT: GeneratorOptionSet = { id: "default", flags: [] };
const ENUM: GeneratorOptionSet = { id: "enum", flags: ["--enum"] };
const GOLDEN_LIMIT_MS = 240_000;
const CANDIDATE_LIMIT_MS = 90_000;
const slow = makeEntry({ name: "slow" });
const fine = makeEntry({ name: "fine" });
const short = makeEntry({ name: "short" });
const alone = makeEntry({ name: "alone" });
const other = makeEntry({ name: "other" });
const last = makeEntry({ name: "last" });
const ENTRIES = [slow, fine, short, alone, other, last];
/** Generator time of the re-runs of `slow/enum` when both take the times the tests give them. */
const SLOW_SPENT_MS = 23_000;

const ok = (durationMs: number): GeneratorRunOutcome => ({
  exitCode: 0,
  isTimedOut: false,
  stderr: "",
  durationMs,
});

/** Outcomes of the second runs by `<entry name>/<option set id>`; a run not listed takes 1 ms. */
type Outcomes = Readonly<Record<string, GeneratorRunOutcome>>;

interface RunnerScript {
  readonly name: string;
  readonly cache: InMemoryFileStore;
  readonly log: string[];
  readonly outcomes: Outcomes;
}

/**
 * A generator whose outcome per case is scripted. It writes the output file, as a real run does,
 * and records each start and end in a log shared by both generators.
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
    const optionSet = run.flags.includes("--enum") ? ENUM : DEFAULT;
    const caseName = `${entry?.name}/${optionSet.id}`;
    log.push(`${name} start ${caseName}`);
    await cache.writeText(InMemoryFileStore.toRelative(run.outputPath), "x");
    log.push(`${name} end ${caseName}`);
    return outcomes[caseName] ?? ok(1);
  }
}

function result(
  entry: CorpusEntry,
  optionSet: GeneratorOptionSet,
  [durationMs, timeLimitMs]: readonly [number, number],
): GenerationResult {
  return {
    entryId: entry.id,
    optionSetId: optionSet.id,
    status: GenerationStatus.Ok,
    durationMs,
    timeLimitMs,
    attemptCount: 1,
    errorExcerpt: "",
  };
}

const golden = (entry: CorpusEntry, optionSet: GeneratorOptionSet, durationMs: number) =>
  result(entry, optionSet, [durationMs, GOLDEN_LIMIT_MS]);
const candidate = (entry: CorpusEntry, optionSet: GeneratorOptionSet, durationMs: number) =>
  result(entry, optionSet, [durationMs, CANDIDATE_LIMIT_MS]);

/**
 * `slow` is too slow in both option sets, most in `enum`; `other` is too slow in `default`, `last`
 * in `enum`; `fine` and `short` are not too slow; `alone` has no candidate run.
 */
function storeResults(cache: InMemoryFileStore): void {
  const goldenResults = [
    golden(slow, DEFAULT, 10_000),
    golden(slow, ENUM, 10_000),
    golden(fine, ENUM, 10_000),
    golden(short, ENUM, 1_000),
    golden(alone, ENUM, 10_000),
    golden(other, DEFAULT, 10_000),
    golden(last, ENUM, 10_000),
  ];
  const candidateResults = [
    candidate(slow, DEFAULT, 25_000),
    candidate(slow, ENUM, 30_000),
    candidate(fine, ENUM, 20_000),
    candidate(short, ENUM, 9_000),
    candidate(other, DEFAULT, 20_001),
    candidate(last, ENUM, 20_001),
  ];
  cache.files.set(generationResultsPath(LABELS.goldenLabel), encodeJson(goldenResults));
  cache.files.set(generationResultsPath(LABELS.candidateLabel), encodeJson(candidateResults));
}

function setUp(outcomes: { readonly golden?: Outcomes; readonly candidate?: Outcomes }) {
  const cache = new InMemoryFileStore();
  storeResults(cache);
  const log: string[] = [];
  const runner = (name: string, scripted: Outcomes | undefined) =>
    new ScriptedRunner({ name, cache, log, outcomes: scripted ?? {} });
  return {
    cache,
    log,
    eraser: new RecordingDirectoryEraser(cache),
    goldenRunner: runner("golden", outcomes.golden),
    candidateRunner: runner("candidate", outcomes.candidate),
    logger: new RecordingLogger(),
  };
}

const OPTIONS = {
  ...LABELS,
  entries: ENTRIES,
  optionSets: [DEFAULT, ENUM],
  budgetMs: 1_000_000,
};
const SLOW_TIMES = { golden: { "slow/enum": ok(11_000) }, candidate: { "slow/enum": ok(12_000) } };
/** The re-run cases in the order they ran, as `<entry name>/<option set id>`. */
const RERUN_CASES = ["slow/enum", "slow/default", "other/default", "last/enum"];
const SPEED_PATH = speedRemeasurementsPath("fork-base", "current");

const caseNames = (remeasurements: readonly { entryId: string; optionSetId: string }[]) =>
  remeasurements.map(({ entryId, optionSetId }) => {
    const entry = ENTRIES.find((candidateEntry) => candidateEntry.id === entryId);
    return `${entry?.name}/${optionSetId}`;
  });

const skippedRecords = (logger: RecordingLogger) =>
  logger.records.filter(({ event }) => event === "speed_remeasurement_skipped");

describe("remeasureSlowCases", () => {
  it("remeasureSlowCases re-runs too-slow cases by ratio and stores their durations", async () => {
    const dependencies = setUp({});

    const remeasurements = await remeasureSlowCases(dependencies, OPTIONS);

    expect(caseNames(remeasurements)).toEqual(RERUN_CASES);
    expect(remeasurements.every(({ goldenMs, candidateMs }) => goldenMs + candidateMs === 2)).toBe(
      true,
    );
    const stored = dependencies.cache.files.get(speedRemeasurementsPath("fork-base", "current"));
    expect(decodeSpeedRemeasurements(stored ?? "")).toEqual(remeasurements);
    expect(dependencies.logger.records).toEqual(
      remeasurements.map((fields) => ({ level: "info", event: "speed_remeasured", fields })),
    );
  });

  it("remeasureSlowCases runs golden then candidate, one case after the other", async () => {
    const dependencies = setUp({});

    await remeasureSlowCases(dependencies, OPTIONS);

    expect(dependencies.log).toEqual(
      RERUN_CASES.flatMap((name) => [
        `golden start ${name}`,
        `golden end ${name}`,
        `candidate start ${name}`,
        `candidate end ${name}`,
      ]),
    );
  });

  it("remeasureSlowCases runs the generators with the case's document, flags, limit", async () => {
    const dependencies = setUp({});

    await remeasureSlowCases(dependencies, OPTIONS);

    const { cache, goldenRunner, candidateRunner } = dependencies;
    const run = (entry: CorpusEntry, optionSet: GeneratorOptionSet) => (label: string) => ({
      schemaPath: cache.resolve(documentPath(entry)),
      outputPath: cache.resolve(remeasuredOutputPath(label, optionSet.id, entry.id)),
      flags: optionSet.flags,
      timeoutMs: label === "fork-base" ? GOLDEN_LIMIT_MS : CANDIDATE_LIMIT_MS,
    });
    const runs = [run(slow, ENUM), run(slow, DEFAULT), run(other, DEFAULT), run(last, ENUM)];
    expect(goldenRunner.runs).toEqual(runs.map((runOf) => runOf("fork-base")));
    expect(candidateRunner.runs).toEqual(runs.map((runOf) => runOf("current")));
  });

  it("remeasureSlowCases erases the folder of the second runs", async () => {
    const dependencies = setUp({});

    await remeasureSlowCases(dependencies, OPTIONS);

    const { cache, eraser } = dependencies;
    expect(eraser.erased).toEqual([cache.resolve(REMEASURE_DIRECTORY)]);
    const paths = [...cache.files.keys()];
    expect(paths.filter((path) => path.startsWith(`${REMEASURE_DIRECTORY}/`))).toEqual([]);
  });

  it("remeasureSlowCases with one case cleared, one confirmed keeps it too slow", async () => {
    // The noisy case of a document has the highest first ratio; its second run clears only it.
    const dependencies = setUp({
      golden: { "slow/enum": ok(10_000), "slow/default": ok(10_000) },
      candidate: { "slow/enum": ok(13_000), "slow/default": ok(30_000) },
    });

    await remeasureSlowCases(dependencies, OPTIONS);

    const { cache } = dependencies;
    const remeasured = await readSpeedRemeasurements(cache, "fork-base", "current");
    const speedOf = (optionSet: GeneratorOptionSet, candidateMs: number) =>
      caseSpeed(
        golden(slow, optionSet, 10_000),
        candidate(slow, optionSet, candidateMs),
        remeasured,
      ).speed;
    expect(speedOf(ENUM, 30_000)).toBe(GenerationSpeed.Slower);
    expect(speedOf(DEFAULT, 25_000)).toBe(GenerationSpeed.TooSlow);
  });

  it("remeasureSlowCases after a case cleared to slower runs the next case", async () => {
    const slower = { golden: { "slow/enum": ok(10_000) }, candidate: { "slow/enum": ok(15_000) } };
    const dependencies = setUp(slower);

    const remeasurements = await remeasureSlowCases(dependencies, OPTIONS);

    expect(caseNames(remeasurements)).toEqual(RERUN_CASES);
  });

  it("remeasureSlowCases without budget skips every case, once per document", async () => {
    const dependencies = setUp({});

    const remeasurements = await remeasureSlowCases(dependencies, { ...OPTIONS, budgetMs: 0 });

    expect(remeasurements).toEqual([]);
    const skipped = skippedRecords(dependencies.logger).map(({ fields }) => fields?.optionSetIds);
    expect(skipped).toEqual(["enum,default", "default", "enum"]);
  });

  it("remeasureSlowCases stores the cases the budget skipped, which stay too slow", async () => {
    const dependencies = setUp({});
    const { cache } = dependencies;

    await remeasureSlowCases(dependencies, { ...OPTIONS, budgetMs: 0 });

    const stored = decodeSpeedRemeasurements(cache.files.get(SPEED_PATH) ?? "");
    const skipReason = RemeasureSkipReason.BudgetSpent;
    expect(caseNames(stored)).toEqual(RERUN_CASES);
    expect(
      stored.every((record) => "skipReason" in record && record.skipReason === skipReason),
    ).toBe(true);
    const secondRuns = await readSpeedRemeasurements(cache, "fork-base", "current");
    const verdict = caseSpeed(
      golden(slow, ENUM, 10_000),
      candidate(slow, ENUM, 30_000),
      secondRuns,
    );
    expect(verdict).toEqual({ speed: GenerationSpeed.TooSlow, remeasurement: null, skipReason });
  });

  it("remeasureSlowCases after a confirmed case leaves the document's rest unrun", async () => {
    // other/default, confirmed too, is the only case of its document: nothing is left to skip.
    const dependencies = setUp({ candidate: { "slow/enum": ok(3), "other/default": ok(3) } });

    const remeasurements = await remeasureSlowCases(dependencies, OPTIONS);

    expect(caseNames(remeasurements)).toEqual(["slow/enum", "other/default", "last/enum"]);
    const stored = decodeSpeedRemeasurements(dependencies.cache.files.get(SPEED_PATH) ?? "");
    expect(stored.filter((record) => "skipReason" in record)).toEqual([
      {
        entryId: slow.id,
        optionSetId: "default",
        skipReason: RemeasureSkipReason.DocumentConfirmed,
      },
    ]);
    expect(skippedRecords(dependencies.logger)).toEqual([
      {
        level: "info",
        event: "speed_remeasurement_skipped",
        fields: {
          entryId: slow.id,
          optionSetIds: "default",
          reason: RemeasureSkipReason.DocumentConfirmed,
          confirmedOptionSetId: "enum",
        },
      },
    ]);
  });

  it("remeasureSlowCases with a failed golden skips its candidate and the document", async () => {
    const stderr = "Error: out of memory\n    at generate (index.js:1:1)\n";
    const dependencies = setUp({ golden: { "slow/enum": { ...ok(7), exitCode: 1, stderr } } });

    const remeasurements = await remeasureSlowCases(dependencies, OPTIONS);

    expect(caseNames(remeasurements)).toEqual(["other/default", "last/enum"]);
    expect(dependencies.log.filter((line) => line.endsWith(" slow/enum"))).toEqual([
      "golden start slow/enum",
      "golden end slow/enum",
    ]);
    expect(dependencies.logger.records).toContainEqual({
      level: "warn",
      event: "speed_remeasurement_failed",
      fields: {
        entryId: slow.id,
        optionSetId: ENUM.id,
        label: "fork-base",
        exitCode: 1,
        isTimedOut: false,
        errorExcerpt: extractErrorExcerpt(stderr),
      },
    });
    expect(skippedRecords(dependencies.logger).map(({ fields }) => fields?.reason)).toEqual([
      RemeasureSkipReason.DocumentConfirmed,
    ]);
  });

  it("remeasureSlowCases with a timed-out candidate stores nothing for it and warns", async () => {
    // A run can exit by itself just as its limit fires: it still took too long to measure.
    const timedOut = { ...ok(5), isTimedOut: true };
    const dependencies = setUp({ candidate: { "slow/enum": timedOut } });

    const remeasurements = await remeasureSlowCases(dependencies, OPTIONS);

    expect(caseNames(remeasurements)).toEqual(["other/default", "last/enum"]);
    expect(dependencies.logger.records).toContainEqual({
      level: "warn",
      event: "speed_remeasurement_failed",
      fields: {
        entryId: slow.id,
        optionSetId: ENUM.id,
        label: "current",
        exitCode: 0,
        isTimedOut: true,
        errorExcerpt: "",
      },
    });
  });

  it.each([
    ["a cleared case", SLOW_TIMES, SLOW_SPENT_MS, ["slow/default", "other/default", "last/enum"]],
    [
      "a failed golden run",
      { golden: { "slow/enum": { ...ok(30_000), exitCode: 1 } } },
      30_000,
      ["other/default", "last/enum"],
    ],
    [
      "a failed candidate run",
      {
        golden: { "slow/enum": ok(11_000) },
        candidate: { "slow/enum": { ...ok(12_000), exitCode: 1 } },
      },
      SLOW_SPENT_MS,
      ["other/default", "last/enum"],
    ],
  ])(
    "remeasureSlowCases after %s that spends the budget skips the other cases and warns",
    async (_name, outcomes, spentMs, skipped) => {
      const dependencies = setUp(outcomes);

      await remeasureSlowCases(dependencies, { ...OPTIONS, budgetMs: spentMs });

      expect(dependencies.log.filter((line) => !line.endsWith(" slow/enum"))).toEqual([]);
      const budgetSkips = skippedRecords(dependencies.logger).filter(
        ({ fields }) => fields?.reason === RemeasureSkipReason.BudgetSpent,
      );
      expect(budgetSkips.map(({ level }) => level)).toEqual(skipped.map(() => "warn"));
      expect(budgetSkips.map(({ fields }) => fields)).toEqual(
        skipped.map((name) => {
          const [entryName, optionSetIds] = name.split("/");
          const entryId = ENTRIES.find((entry) => entry.name === entryName)?.id;
          const reason = RemeasureSkipReason.BudgetSpent;
          return { entryId, optionSetIds, reason, spentMs, budgetMs: spentMs };
        }),
      );
    },
  );

  it("remeasureSlowCases with budget left runs cases until their re-runs spend it", async () => {
    const dependencies = setUp(SLOW_TIMES);

    const remeasuring = remeasureSlowCases(dependencies, {
      ...OPTIONS,
      budgetMs: SLOW_SPENT_MS + 1,
    });

    expect(caseNames(await remeasuring)).toEqual(["slow/enum", "slow/default"]);
  });

  it.each([
    ["the manifest", { entries: [fine, short, alone, other, last] }],
    ["the matrix", { optionSets: [DEFAULT] }],
  ])("remeasureSlowCases fails on a too-slow case missing from %s", async (_name, missing) => {
    const dependencies = setUp({});

    const remeasuring = remeasureSlowCases(dependencies, { ...OPTIONS, ...missing });

    await expect(remeasuring).rejects.toMatchObject({ code: HarnessErrorCode.StoredFileInvalid });
    expect(dependencies.eraser.erased).toEqual([dependencies.cache.resolve(REMEASURE_DIRECTORY)]);
  });
});
