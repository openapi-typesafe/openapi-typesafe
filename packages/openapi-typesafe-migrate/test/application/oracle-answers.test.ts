import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { makeFor } from "../support/gnu-make.js";
import { CORPORA, caseKey, oracleVersions, recordedAnswers } from "../support/oracle-answers.js";
import { fuzzCases } from "../support/shell-fuzz.js";
import { oraclePrograms } from "../support/shell-fuzz-oracle.js";

/**
 * The recorded oracle answers of the seed gate (oracle-answers.ts) against the live oracles, on
 * a small sample of each corpus, in the job that builds the pinned oracles. A changed grammar
 * or oracle version shows here first: record the answers again.
 */

const SAMPLE_PER_CORPUS = 3;
/** Each case starts bash, or make and a bash per recipe line. */
const SAMPLE_TIMEOUT_MS = 120_000;

describe("the recorded oracle answers", () => {
  it("the recorded answers are those of the live oracles", {
    timeout: SAMPLE_TIMEOUT_MS,
  }, (context) => {
    const oracle = { bash: bash5For(context), make: makeFor(context) };
    const { versions, answers } = recordedAnswers();

    const differences = CORPORA.flatMap(({ kind, seed, count }) =>
      fuzzCases(kind, seed, count)
        .slice(0, SAMPLE_PER_CORPUS)
        .flatMap((fuzz, index) => {
          const make = kind === "script" ? undefined : oracle.make;
          const live = oraclePrograms(fuzz, { ...oracle, make }) ?? null;
          const recorded = answers.get(caseKey(fuzz));
          const isSame = JSON.stringify(live) === JSON.stringify(recorded);
          return isSame ? [] : [`${kind} ${seed}#${index}: ${JSON.stringify(live)}`];
        }),
    );

    expect(versions).toBe(oracleVersions(oracle.bash, oracle.make));
    expect(differences).toEqual([]);
  });
});
