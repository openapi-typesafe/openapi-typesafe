import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { makeFor } from "../support/gnu-make.js";
import {
  CORPORA,
  caseKey,
  codeHash,
  oracleCodeHash,
  oracleVersions,
  recordedAnswers,
} from "../support/oracle-answers.js";
import { seededRandom } from "../support/seeded-random.js";
import { fuzzCases } from "../support/shell-fuzz.js";
import { oraclePrograms } from "../support/shell-fuzz-oracle.js";

/**
 * The recorded oracle answers of the seed gate (oracle-answers.ts) against the live oracles, in
 * the job that builds the pinned oracles. Each corpus gives a sample of its cases, picked by
 * ORACLE_SAMPLE_SEED: CI sets it from the date, so other cases are checked each day, and the
 * test name shows it, so a failure can be run again. A changed oracle shows here: record again.
 */

const SAMPLE_PER_CORPUS = 20;
const DEFAULT_SAMPLE_SEED = 1;
const SAMPLE_SEED = Number(process.env.ORACLE_SAMPLE_SEED ?? DEFAULT_SAMPLE_SEED);
/** Each case starts bash, or make and a bash per recipe line: about a second, more under load. */
const SAMPLE_TIMEOUT_MS = 180_000;

/** `size` distinct indices below `count`, picked by `random`. */
function sampleIndices(count: number, size: number, random: () => number): number[] {
  const picked = new Set<number>();
  while (picked.size < Math.min(size, count)) {
    picked.add(Math.floor(random() * count));
  }
  return [...picked].sort((left, right) => left - right);
}

describe(`the recorded oracle answers (sample seed ${SAMPLE_SEED})`, () => {
  it("the dump was recorded with the oracle code of this tree", () => {
    expect(recordedAnswers().oracleCode).toBe(oracleCodeHash());
  });

  // A checkout with CRLF line endings must give the dump the same hash as one with LF.
  it("codeHash gives code with CRLF line endings the hash of the same code with LF", () => {
    expect(codeHash(["a\r\nb\r\n"])).toBe(codeHash(["a\nb\n"]));
  });

  it.for(CORPORA.map((corpus, at) => ({ ...corpus, at })))(
    "the recorded answers of the $kind cases of seed $seed are those of the live oracles",
    { timeout: SAMPLE_TIMEOUT_MS },
    ({ kind, seed, count, at }, context) => {
      const oracle = { bash: bash5For(context), make: makeFor(context) };
      const { versions, answers } = recordedAnswers();
      const cases = fuzzCases(kind, seed, count);
      const random = seededRandom(SAMPLE_SEED * CORPORA.length + at);

      const differences = sampleIndices(count, SAMPLE_PER_CORPUS, random).flatMap((index) => {
        const fuzz = cases[index] as (typeof cases)[number];
        const make = kind === "script" ? undefined : oracle.make;
        const live = oraclePrograms(fuzz, { ...oracle, make }) ?? null;
        const isSame = JSON.stringify(live) === JSON.stringify(answers.get(caseKey(fuzz)));
        return isSame ? [] : [`${kind} ${seed}#${index}: ${JSON.stringify(live)}`];
      });

      expect(versions).toBe(oracleVersions(oracle.bash, oracle.make));
      expect(differences).toEqual([]);
    },
  );
});
