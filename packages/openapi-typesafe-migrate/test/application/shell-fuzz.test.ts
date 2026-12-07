import { describe, expect, it } from "vitest";
import { bash5For, type Skipper } from "../support/bash-oracle.js";
import { makeFor } from "../support/gnu-make.js";
import { FUZZ_KINDS, type FuzzCase, fuzzCases } from "../support/shell-fuzz.js";
import { oraclePrograms } from "../support/shell-fuzz-oracle.js";
import { checkedProperties, toolResult } from "../support/shell-fuzz-tool.js";

/**
 * The seeded run of the differential fuzz of shell-fuzz.ts, small enough for every test run;
 * shell-fuzz-cli.ts runs more cases and compares with an earlier version. The oracles are bash 5
 * (bash-oracle.ts) and GNU make 4 (gnu-make.ts); a test without its oracle is skipped with the
 * reason, never passed (macOS bash 3.2 reads `case` in `$(…)` wrongly, so it is no oracle). No
 * property may break (ADR-048 step 5 closed the last known miss).
 */
const SEED = 19;
const CASES_PER_KIND = 60;
const MIN_READ_SHARE = 0.5;
/** Each case starts bash, or make and a bash per recipe line: about 0.15 s. */
const FUZZ_TIMEOUT_MS = 120_000;

/** The oracles a case needs, or a skip of the test that says which one is missing. */
function oracleFor(fuzz: FuzzCase, context: Skipper) {
  const bash = bash5For(context);
  return { bash, make: fuzz.scripts === undefined ? makeFor(context) : undefined };
}

describe("the readers against bash and GNU make", () => {
  it.for(FUZZ_KINDS)(
    "the %s cases keep every property",
    { timeout: FUZZ_TIMEOUT_MS },
    async (kind, context) => {
      const cases = fuzzCases(kind, SEED + FUZZ_KINDS.indexOf(kind), CASES_PER_KIND);
      const broken: string[] = [];
      let readCount = 0;

      for (const fuzz of cases) {
        const programs = oraclePrograms(fuzz, oracleFor(fuzz, context));
        if (programs !== undefined) {
          readCount++;
          const found = checkedProperties(fuzz, programs, await toolResult(fuzz));
          broken.push(...found.map((problem) => `${problem}\n${fuzz.text}`));
        }
      }

      // A case make cannot read is not checked; a run that checks none checked nothing.
      context.skip(readCount === 0, `make read none of the ${kind} cases`);
      expect(broken).toEqual([]);
      expect(readCount >= cases.length * MIN_READ_SHARE).toBe(true);
    },
  );
});
