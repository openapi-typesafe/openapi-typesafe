import { describe, expect, it } from "vitest";
import { bash5For, type Skipper } from "../support/bash-oracle.js";
import { makeFor } from "../support/gnu-make.js";
import { KNOWN_OLD_READER_MISSES, knownOldReaderMiss } from "../support/known-misses.js";
import { caseFile, FUZZ_KINDS, type FuzzCase, fuzzCases } from "../support/shell-fuzz.js";
import { brokenProperties, oraclePrograms } from "../support/shell-fuzz-oracle.js";
import { toolResult } from "../support/shell-fuzz-tool.js";

/**
 * The seeded run of the differential fuzz of shell-fuzz.ts, small enough for every test run;
 * shell-fuzz-cli.ts runs more cases and compares with an earlier version. The oracles are bash 5
 * (bash-oracle.ts) and GNU make 4 (gnu-make.ts); a test without its oracle is skipped with the
 * reason, never passed (macOS bash 3.2 reads `case` in `$(…)` wrongly, so it is no oracle). A
 * broken property must be a known miss of the old readers (known-misses.ts), and each known
 * miss must still show on its witness: a step of ADR-048 that removes a miss removes its entry.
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
    "the %s cases keep every property but the known misses",
    { timeout: FUZZ_TIMEOUT_MS },
    async (kind, context) => {
      const cases = fuzzCases(kind, SEED + FUZZ_KINDS.indexOf(kind), CASES_PER_KIND);
      const broken: string[] = [];
      let readCount = 0;

      for (const fuzz of cases) {
        const programs = oraclePrograms(fuzz, oracleFor(fuzz, context));
        if (programs !== undefined) {
          readCount++;
          const found = brokenProperties(fuzz, programs, await toolResult(fuzz));
          const unknown = found.filter(
            (problem) => knownOldReaderMiss(fuzz, problem) === undefined,
          );
          broken.push(...unknown.map((problem) => `${problem}\n${fuzz.text}`));
        }
      }

      // A case make cannot read is not checked; a run that checks none checked nothing.
      context.skip(readCount === 0, `make read none of the ${kind} cases`);
      expect(broken).toEqual([]);
      expect(readCount >= cases.length * MIN_READ_SHARE).toBe(true);
    },
  );

  it("exempts a case only by the generator and the noise line its entry keys to both", () => {
    const generator = "case x in x) npx openapi-typescript a.yaml -it;; esac";
    const alone = caseFile("script", { generator, noise: [] });
    const continued = caseFile("script", { generator, noise: ["x=1; foo \\"] });

    expect(knownOldReaderMiss(alone, "false rename: runs nothing")).toBeUndefined();
    expect(knownOldReaderMiss(continued, "false rename: runs nothing")).toMatch(/^step 2: /);
  });

  it("exempts no silent miss of a name the generator does not run", () => {
    const names = [
      "xopenapi-typescript",
      "openapi-typescriptx",
      "openapi-fetch",
      "openapi-typescript/x",
    ];
    const cases = names.map((name) =>
      caseFile("eval", { generator: `X=$(npx "$V"${name} a.yaml -it)`, noise: [] }),
    );

    expect(cases.map((fuzz) => knownOldReaderMiss(fuzz, "silent miss: x"))).toEqual(
      names.map(() => undefined),
    );
    // A make reference is filled before the shell reads the eval text: plain glue, no step 4 key.
    const madeRef = caseFile("eval", {
      generator: "chronic npx $(MV)openapi-typescript a.yaml",
      noise: [],
    });
    expect(knownOldReaderMiss(madeRef, "silent miss: x")).toBeUndefined();
  });

  it.for(KNOWN_OLD_READER_MISSES.map((miss) => [`step ${miss.step}: ${miss.rule}`, miss] as const))(
    "the known miss %s still shows on its witness",
    async ([, miss], context) => {
      const programs = oraclePrograms(miss.witness, oracleFor(miss.witness, context));

      const found = brokenProperties(miss.witness, programs ?? [], await toolResult(miss.witness));

      expect(programs).toBeDefined();
      expect(found.some((problem) => knownOldReaderMiss(miss.witness, problem) !== undefined)).toBe(
        true,
      );
    },
  );
});
