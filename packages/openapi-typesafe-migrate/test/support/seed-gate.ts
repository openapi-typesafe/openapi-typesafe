import { describe, expect, it } from "vitest";
import { caseKey, KIND_COUNTS, oracleCodeHash, recordedAnswers } from "./oracle-answers.js";
import { type FuzzKind, fuzzCases } from "./shell-fuzz.js";
import { brokenProperties } from "./shell-fuzz-oracle.js";
import { toolResult } from "./shell-fuzz-tool.js";

/**
 * The seed gate of ADR-048, which took the place of the shadow gates of steps 2 and 4 when step 4
 * deleted the old split reader: on the fuzz corpus of the shadow seeds, every decision of the
 * shared parser and policy keeps each property that bash 5 and GNU make 4 check. The oracles'
 * answers are recorded (oracle-answers.ts); each seed and kind is a test file of its own
 * (test/application/seeds/), so vitest runs them side by side.
 */

/** A corpus takes about a second of the tool; several on a loaded machine or under coverage. */
const SEED_TIMEOUT_MS = 60_000;
const MIN_READ_SHARE = 0.5;
const REGENERATE =
  "record them with: node --import ./test/support/register-typescript-imports.mjs " +
  "test/support/record-oracle-answers.ts (BASH5 and GNU_MAKE set)";

/** The test of one seed and kind against the recorded answers of the oracles. */
export function seedGate(kind: FuzzKind, seed: number): void {
  const count = KIND_COUNTS.find(([counted]) => counted === kind)?.[1] ?? 0;
  describe("the readers against bash and GNU make, on the shadow seeds", () => {
    it(`the ${kind} cases of seed ${seed} keep every property`, {
      timeout: SEED_TIMEOUT_MS,
    }, async () => {
      const { answers, oracleCode } = recordedAnswers();
      expect(oracleCode, `the dump is of other oracle code: ${REGENERATE}`).toBe(oracleCodeHash());
      const broken: string[] = [];
      const unrecorded: number[] = [];
      let readCount = 0;
      for (const [index, fuzz] of fuzzCases(kind, seed, count).entries()) {
        const programs = answers.get(caseKey(fuzz));
        if (programs === undefined) {
          unrecorded.push(index);
        } else if (programs !== null) {
          readCount++;
          const found = brokenProperties(fuzz, programs, await toolResult(fuzz));
          broken.push(...found.map((problem) => `${seed}#${index} ${problem}\n${fuzz.text}`));
        }
      }

      expect(unrecorded, `cases without recorded oracle answers: ${REGENERATE}`).toEqual([]);
      expect(broken).toEqual([]);
      expect(readCount >= count * MIN_READ_SHARE).toBe(true);
    });
  });
}
