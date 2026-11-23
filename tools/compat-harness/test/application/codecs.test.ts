import { describe, expect, it } from "vitest";
import {
  decodeComparisonResults,
  decodeGenerationResults,
  decodeManifest,
  decodeOptInResults,
  decodeShardDescriptor,
  decodeShardWeights,
  decodeSpeedRemeasurements,
  encodeJson,
  encodeShardWeights,
} from "../../src/application/codecs.ts";
import { HarnessErrorCode } from "../../src/domain/errors.ts";
import { GenerationSpeed, NOT_SLOWER } from "../../src/domain/generation-speed.ts";
import { createManifest } from "../../src/domain/manifest.ts";
import { makeEntry } from "../fakes/corpus-entries.ts";

const storedFileError = expect.objectContaining({ code: HarnessErrorCode.StoredFileInvalid });

describe("encodeJson", () => {
  it("encodeJson indents with two spaces and ends with a newline", () => {
    expect(encodeJson({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}\n');
  });
});

describe("decodeManifest", () => {
  it("decodeManifest round-trips an encoded manifest", () => {
    const manifest = createManifest([makeEntry({ name: "a", sha256: "f".repeat(64) })]);

    expect(decodeManifest(encodeJson(manifest))).toEqual(manifest);
  });

  it("decodeManifest with a malformed hash throws STORED_FILE_INVALID", () => {
    const manifest = createManifest([makeEntry({ name: "a", sha256: "not-a-hash" })]);

    expect(() => decodeManifest(encodeJson(manifest))).toThrow(storedFileError);
  });

  it("decodeManifest with invalid JSON throws STORED_FILE_INVALID", () => {
    expect(() => decodeManifest("{")).toThrow(storedFileError);
  });
});

describe("decodeGenerationResults and decodeComparisonResults", () => {
  it("decodeGenerationResults accepts valid results", () => {
    const results = [
      {
        entryId: "e",
        optionSetId: "default",
        status: "ok",
        durationMs: 1,
        timeLimitMs: 120_000,
        attemptCount: 1,
        errorExcerpt: "",
      },
    ];

    expect(decodeGenerationResults(encodeJson(results))).toEqual(results);
  });

  it("decodeComparisonResults reads results without intentional differences as none", () => {
    const stored = [
      {
        entryId: "e",
        optionSetId: "default",
        status: "identical",
        firstDifferentLine: null,
        differentLineCount: 0,
        differentTypeNames: [],
      },
    ];

    expect(decodeComparisonResults(encodeJson(stored))[0]?.intentionalDifferenceIds).toEqual([]);
  });

  it("decodeComparisonResults reads results without speed or type-check time as unmeasured", () => {
    const stored = [
      {
        entryId: "e",
        optionSetId: "default",
        status: "identical",
        firstDifferentLine: null,
        differentLineCount: 0,
        differentTypeNames: [],
      },
    ];

    const [result] = decodeComparisonResults(encodeJson(stored));

    expect([result?.speed, result?.typeCheckMs]).toEqual([NOT_SLOWER, 0]);
  });

  it("decodeComparisonResults reads a speed verdict without a skip reason as re-measured", () => {
    const speed = { speed: GenerationSpeed.TooSlow, remeasurement: null };
    const stored = [
      {
        entryId: "e",
        optionSetId: "default",
        status: "identical",
        firstDifferentLine: null,
        differentLineCount: 0,
        differentTypeNames: [],
        speed,
      },
    ];

    const [result] = decodeComparisonResults(encodeJson(stored));

    expect(result?.speed).toEqual({ ...speed, skipReason: null });
  });

  it("decodeComparisonResults with an unknown status throws STORED_FILE_INVALID", () => {
    const results = [
      {
        entryId: "e",
        optionSetId: "default",
        status: "almost",
        firstDifferentLine: null,
        differentLineCount: 0,
        differentTypeNames: [],
      },
    ];

    expect(() => decodeComparisonResults(encodeJson(results))).toThrow(storedFileError);
  });
});

describe("decodeOptInResults", () => {
  it("decodeOptInResults round-trips stored checks", () => {
    const checks = [
      {
        entryId: "e",
        optionSetId: "blob",
        baselineOptionSetId: "default",
        status: "more-errors",
        errorCount: 3,
        baselineErrorCount: 1,
      },
    ];

    expect(decodeOptInResults(encodeJson(checks))).toEqual(checks);
  });

  it("decodeOptInResults with an unknown status throws STORED_FILE_INVALID", () => {
    const checks = [
      {
        entryId: "e",
        optionSetId: "blob",
        baselineOptionSetId: "default",
        status: "worse",
        errorCount: null,
        baselineErrorCount: null,
      },
    ];

    expect(() => decodeOptInResults(encodeJson(checks))).toThrow(storedFileError);
  });
});

describe("decodeShardDescriptor", () => {
  it("decodeShardDescriptor reads index, count and entry positions", () => {
    const text = '{"index":2,"count":16,"entryPositions":{"e":3}}';

    expect(decodeShardDescriptor(text)).toEqual({ index: 2, count: 16, entryPositions: { e: 3 } });
  });

  it.each([
    '{"index":3,"count":2,"entryPositions":{}}',
    '{"index":0,"count":2,"entryPositions":{}}',
    '{"index":1,"count":2}',
    '{"index":1,"count":2,"entryPositions":{"e":-1}}',
    '{"index":1,"count":2,"entryPositions":{"e":1.5}}',
  ])("decodeShardDescriptor with %s throws STORED_FILE_INVALID", (text) => {
    expect(() => decodeShardDescriptor(text)).toThrow(storedFileError);
  });
});

describe("decodeShardWeights", () => {
  it("decodeShardWeights round-trips encoded weights", () => {
    const weights = new Map([
      ["a", 12],
      ["b", 0],
    ]);

    expect(decodeShardWeights(encodeShardWeights("from tests", weights))).toEqual(weights);
  });

  it("decodeShardWeights with a negative weight throws STORED_FILE_INVALID", () => {
    const text = encodeJson({ description: "from tests", weights: { a: -1 } });

    expect(() => decodeShardWeights(text)).toThrow(storedFileError);
  });
});

describe("decodeSpeedRemeasurements", () => {
  it("decodeSpeedRemeasurements round-trips stored re-measurements", () => {
    const stored = [{ entryId: "e", optionSetId: "enum", goldenMs: 10_000, candidateMs: 12_000 }];

    expect(decodeSpeedRemeasurements(encodeJson(stored))).toEqual(stored);
  });

  it("decodeSpeedRemeasurements round-trips skipped cases with their reason", () => {
    const stored = [
      { entryId: "e", optionSetId: "enum", goldenMs: 10_000, candidateMs: 12_000 },
      { entryId: "e", optionSetId: "default", skipReason: "budget-spent" },
    ];

    expect(decodeSpeedRemeasurements(encodeJson(stored))).toEqual(stored);
  });

  it("decodeSpeedRemeasurements with an unknown skip reason throws STORED_FILE_INVALID", () => {
    const stored = [{ entryId: "e", optionSetId: "enum", skipReason: "tired" }];

    expect(() => decodeSpeedRemeasurements(encodeJson(stored))).toThrow(storedFileError);
  });

  it("decodeSpeedRemeasurements with a negative duration throws STORED_FILE_INVALID", () => {
    const stored = [{ entryId: "e", optionSetId: "enum", goldenMs: -1, candidateMs: 12_000 }];

    expect(() => decodeSpeedRemeasurements(encodeJson(stored))).toThrow(storedFileError);
  });
});
