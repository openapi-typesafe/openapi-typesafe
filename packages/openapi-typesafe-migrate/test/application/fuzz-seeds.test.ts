import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { makeFor } from "../support/gnu-make.js";
import { type FuzzKind, fuzzCases } from "../support/shell-fuzz.js";
import { brokenProperties, oraclePrograms } from "../support/shell-fuzz-oracle.js";
import { toolResult } from "../support/shell-fuzz-tool.js";

/**
 * The seed gate of ADR-048, which took the place of the shadow gates of steps 2 and 4 when step 4
 * deleted the old split reader: on the fuzz corpus of the shadow seeds, every decision of the
 * shared parser and policy keeps each property that bash 5 and GNU make 4 check. shell-fuzz.test.ts
 * runs one small seed per kind; this gate runs the larger corpus the shadows ran.
 */

const SEEDS = [19, 1414, 4444, 5555];
/** The kinds the shadows compared, and how many cases of each per seed. */
const KIND_COUNTS: readonly (readonly [FuzzKind, number])[] = [
  ["script", 500],
  ["recipe", 250],
  ["oneshell", 250],
];
/** Each case starts bash, or make and a bash per recipe line: about 0.1 s, several under load. */
const SEED_TIMEOUT_MS = 900_000;
const MIN_READ_SHARE = 0.5;

/** One test per seed and kind, so each fits its timeout and a failure names its corpus. */
const CORPORA = SEEDS.flatMap((seed) =>
  KIND_COUNTS.map(([kind, count]) => [kind, seed, count] as const),
);

describe("the readers against bash and GNU make, on the shadow seeds", () => {
  it.for(CORPORA)(
    "the %s cases of seed %i keep every property",
    { timeout: SEED_TIMEOUT_MS },
    async ([kind, seed, count], context) => {
      const oracle = {
        bash: bash5For(context),
        make: kind === "script" ? undefined : makeFor(context),
      };
      const broken: string[] = [];
      let readCount = 0;

      for (const [index, fuzz] of fuzzCases(kind, seed, count).entries()) {
        const programs = oraclePrograms(fuzz, oracle);
        if (programs !== undefined) {
          readCount++;
          const found = brokenProperties(fuzz, programs, await toolResult(fuzz));
          broken.push(...found.map((problem) => `${seed}#${index} ${problem}\n${fuzz.text}`));
        }
      }

      expect(broken).toEqual([]);
      expect(readCount >= count * MIN_READ_SHARE).toBe(true);
    },
  );
});
