import { describe, expect, it } from "vitest";
import type { Skipper } from "../support/bash-oracle.js";
import { type HostLanguage, type HostProgram, hostProgram } from "../support/host-programs.js";
import { pwshFor } from "../support/powershell-oracle.js";
import { CAN_START_STUBS, migratedProgram, startedRuns } from "../support/program-oracle.js";
import { withNewNames } from "../support/runner-oracle.js";
import { picker } from "../support/shell-grammar.js";

/**
 * Random programs against their real interpreters: after the migration only the new generator is
 * installed, and each block runs it with the same words under their new names, or a step stands at
 * the block. A lookup that keeps the old name, a flag that a value hides and a run that is left
 * behind each break a block, so none of them is silent.
 */

/** The seed that the floor is measured on; CI adds the date as another one. */
const FIXED_SEED = 19;
const SEEDS = [...new Set([FIXED_SEED, Number(process.env.ORACLE_SAMPLE_SEED ?? FIXED_SEED)])];
const PROGRAMS = 6;
const BLOCKS = 8;
/** The least share of blocks that are renamed, over the forms that prove nothing too. */
const MIN_RENAMED = 0.3;
const FUZZ_TIMEOUT_MS = 170_000;

type InterpreterFor = (context: Skipper) => string;
const INTERPRETERS: readonly (readonly [HostLanguage, InterpreterFor])[] = [
  ["javascript", () => process.execPath],
  ["python", () => "python3"],
  ["powershell", pwshFor],
];
const CASES = SEEDS.flatMap((seed) =>
  INTERPRETERS.map(([language, interpreterFor]) => ({ language, interpreterFor, seed })),
);

/** The blocks of a program by what the migration did to them. */
async function checked(program: HostProgram, interpreter: string) {
  const { path, text, blocks } = program;
  const migrated = await migratedProgram(path, text);
  const before = startedRuns(interpreter, path, text, ["openapi-typescript"]);
  const after = startedRuns(interpreter, path, migrated.text, ["openapi-typesafe"]);
  const stepLines = migrated.steps.map((step) =>
    "location" in step ? Number(step.location?.split(":").at(-1)) : 0,
  );
  return blocks.map(({ spec, from, to }) => {
    const [old, renamed] = [before, after].map((runs) =>
      runs.filter((run) => run.includes(`[${spec}]`)),
    );
    const isRenamed = old?.length === 1 && renamed?.join() === old.map(withNewNames).join();
    const hasStep = stepLines.some((line) => from <= line && line <= to);
    const block = migrated.text
      .split("\n")
      .slice(from - 1, to)
      .join("\n");
    return {
      isRenamed,
      problem: isRenamed || hasStep ? undefined : `${block}\n${renamed?.join()}`,
    };
  });
}

describe("the generators that a program starts, against its interpreter", () => {
  it.skipIf(!CAN_START_STUBS).for(CASES)(
    "migrateProject of random $language programs of seed $seed leaves no silent block",
    { timeout: FUZZ_TIMEOUT_MS },
    async ({ language, interpreterFor, seed }, context) => {
      const interpreter = interpreterFor(context);
      const random = picker(seed);

      const results = [];
      for (let index = 0; index < PROGRAMS; index += 1) {
        results.push(...(await checked(hostProgram(language, random, BLOCKS), interpreter)));
      }

      expect(results.flatMap(({ problem }) => problem ?? [])).toEqual([]);
      if (seed === FIXED_SEED) {
        const renamed = results.filter(({ isRenamed }) => isRenamed);
        expect(renamed.length / results.length).toBeGreaterThan(MIN_RENAMED);
      }
    },
  );
});
