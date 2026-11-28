import { describe, expect, it } from "vitest";
import { MAKE } from "../support/gnu-make.js";
import {
  brokenProperties,
  type FuzzKind,
  fuzzCases,
  oraclePrograms,
} from "../support/shell-fuzz.js";
import { toolResult } from "../support/shell-fuzz-tool.js";

/**
 * The seeded run of the differential fuzz of shell-fuzz.ts, small enough for every test run;
 * shell-fuzz-cli.ts runs more cases and compares with an earlier version. It needs bash, and
 * GNU make 4 for the Makefile cases (gnu-make.ts says when those are skipped).
 */
const SEED = 19;
const CASES_PER_KIND = 60;
const MIN_READ_SHARE = 0.5;
/** Each case starts bash, or make and a bash per recipe line: about 0.15 s. */
const FUZZ_TIMEOUT_MS = 60_000;
const HAS_BASH = process.platform !== "win32";

const KINDS: readonly FuzzKind[] = ["script", "recipe", "eval", "nested"];

describe.skipIf(!HAS_BASH)("the readers against bash and GNU make", () => {
  it.each(KINDS)(
    "the %s cases keep every property",
    async (kind) => {
      const skipsMake = kind !== "script" && MAKE === undefined;
      const broken: string[] = [];
      let readCount = 0;

      for (const fuzz of skipsMake
        ? []
        : fuzzCases(kind, SEED + KINDS.indexOf(kind), CASES_PER_KIND)) {
        const programs = oraclePrograms(fuzz, MAKE);
        if (programs !== undefined) {
          readCount++;
          const found = brokenProperties(fuzz, programs, await toolResult(fuzz));
          broken.push(...found.map((problem) => `${problem}\n${fuzz.text}`));
        }
      }

      expect(broken).toEqual([]);
      // A case make cannot read is skipped; most must be read, or the run checks nothing.
      expect(skipsMake || readCount >= CASES_PER_KIND * MIN_READ_SHARE).toBe(true);
    },
    FUZZ_TIMEOUT_MS,
  );
});
