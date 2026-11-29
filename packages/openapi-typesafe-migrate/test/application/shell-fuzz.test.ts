import { describe, expect, it } from "vitest";
import { BASH5, resolveBash } from "../support/bash-oracle.js";
import { MAKE } from "../support/gnu-make.js";
import { KNOWN_OLD_READER_MISSES, knownOldReaderMiss } from "../support/intended-differences.js";
import { FUZZ_KINDS, type FuzzCase, fuzzCases } from "../support/shell-fuzz.js";
import { brokenProperties, oraclePrograms } from "../support/shell-fuzz-oracle.js";
import { toolResult } from "../support/shell-fuzz-tool.js";

/**
 * The seeded run of the differential fuzz of shell-fuzz.ts, small enough for every test run;
 * shell-fuzz-cli.ts runs more cases and compares with an earlier version. The oracle is bash 5
 * (bash-oracle.ts) and GNU make 4 (gnu-make.ts). Without bash 5 the cases that only bash 5 reads
 * right are skipped and the others run on the system bash; Windows has no bash. A broken property
 * must be a known miss of the old readers (intended-differences.ts), and each known miss must
 * still show on its witness: a step of ADR-048 that removes a miss removes its entry too.
 */
const SEED = 19;
const CASES_PER_KIND = 60;
const MIN_READ_SHARE = 0.5;
/** Each case starts bash, or make and a bash per recipe line: about 0.15 s. */
const FUZZ_TIMEOUT_MS = 120_000;
const SYSTEM_BASH = process.platform === "win32" ? undefined : resolveBash("bash");
const BASH = BASH5 ?? SYSTEM_BASH;

/** The oracle for a case, or undefined when this machine has none that reads it right. */
function oracleFor(fuzz: FuzzCase) {
  const bash = fuzz.needsBash5 ? BASH5 : BASH;
  const needsMake = fuzz.scripts === undefined;
  return bash === undefined || (needsMake && MAKE === undefined) ? undefined : { bash, make: MAKE };
}

if (BASH5 === undefined) {
  process.stderr.write("shell fuzz: cases that need bash 5 are skipped (see bash-oracle.ts)\n");
}

describe.skipIf(BASH === undefined)("the readers against bash and GNU make", () => {
  it.each(FUZZ_KINDS)(
    "the %s cases keep every property but the known misses",
    async (kind) => {
      const broken: string[] = [];
      let readCount = 0;
      let runCount = 0;

      for (const fuzz of fuzzCases(kind, SEED + FUZZ_KINDS.indexOf(kind), CASES_PER_KIND)) {
        const oracle = oracleFor(fuzz);
        const programs = oracle === undefined ? undefined : oraclePrograms(fuzz, oracle);
        runCount += oracle === undefined ? 0 : 1;
        if (programs !== undefined) {
          readCount++;
          const found = brokenProperties(fuzz, programs, await toolResult(fuzz));
          const unknown = found.filter(
            (problem) => knownOldReaderMiss(fuzz, problem) === undefined,
          );
          broken.push(...unknown.map((problem) => `${problem}\n${fuzz.text}`));
        }
      }

      expect(broken).toEqual([]);
      // A case make cannot read is skipped; most must be read, or the run checks nothing.
      expect(readCount >= runCount * MIN_READ_SHARE).toBe(true);
    },
    FUZZ_TIMEOUT_MS,
  );

  it.each(
    KNOWN_OLD_READER_MISSES.map((miss) => [`step ${miss.step}: ${miss.rule}`, miss] as const),
  )("the known miss %s still shows on its witness", async (_name, miss) => {
    const oracle = oracleFor(miss.witness);
    if (oracle === undefined) {
      return;
    }

    const programs = oraclePrograms(miss.witness, oracle) ?? [];
    const found = brokenProperties(miss.witness, programs, await toolResult(miss.witness));

    expect(found.some((problem) => knownOldReaderMiss(miss.witness, problem) !== undefined)).toBe(
      true,
    );
  });
});
