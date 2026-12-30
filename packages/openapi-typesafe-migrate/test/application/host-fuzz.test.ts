import { describe, expect, it } from "vitest";
import { type HostLanguage, type HostProgram, hostProgram } from "../support/host-programs.js";
import { migratedProgram, startedRuns } from "../support/program-oracle.js";
import { withNewNames } from "../support/runner-oracle.js";
import { picker } from "../support/shell-grammar.js";

/**
 * Random programs against their real interpreters: after the migration only the new generator is
 * installed, and each block runs it with the same words under their new names, or a step stands at
 * the block. A lookup that keeps the old name, a flag that a value hides and a run that is left
 * behind each break a block, so none of them is silent.
 */

const PWSH = process.env.PWSH ?? "";
/** The seed of the pull requests, and more of them where a run asks for it. */
const FIRST_SEED = 19;
const SEEDS = Number(process.env.HOST_FUZZ_SEEDS ?? 1);
const PROGRAMS = 6;
const BLOCKS = 8;
/** The least share of blocks that are renamed, over the forms that prove nothing too. */
const MIN_RENAMED = 0.3;
const FUZZ_TIMEOUT_MS = 170_000;

const INTERPRETERS: readonly (readonly [HostLanguage, string])[] = [
  ["javascript", process.execPath],
  ["python", "python3"],
  ["powershell", PWSH],
];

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
  it.each(INTERPRETERS.filter(([, interpreter]) => interpreter !== ""))(
    "migrateProject of random %s programs leaves no silent block",
    { timeout: FUZZ_TIMEOUT_MS },
    async (language, interpreter) => {
      const results = [];
      for (let seed = FIRST_SEED; seed < FIRST_SEED + SEEDS; seed += 1) {
        const random = picker(seed);
        for (let index = 0; index < PROGRAMS; index += 1) {
          results.push(...(await checked(hostProgram(language, random, BLOCKS), interpreter)));
        }
      }

      expect(results.flatMap(({ problem }) => problem ?? [])).toEqual([]);
      const renamed = results.filter(({ isRenamed }) => isRenamed);
      expect(renamed.length / results.length).toBeGreaterThan(MIN_RENAMED);
    },
  );
});
