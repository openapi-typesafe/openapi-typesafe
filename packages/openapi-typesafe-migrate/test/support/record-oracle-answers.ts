import { writeFileSync } from "node:fs";
import { BASH5 } from "./bash-oracle.js";
import { MAKE } from "./gnu-make.js";
import {
  ANSWERS_PATH,
  answersText,
  CORPORA,
  caseKey,
  type OracleAnswer,
  oracleCodeHash,
  oracleVersions,
  recordedAnswers,
} from "./oracle-answers.js";
import { fuzzCases } from "./shell-fuzz.js";
import { type Oracle, oraclePrograms } from "./shell-fuzz-oracle.js";

/**
 * Records the answers of bash 5 and GNU make 4 on the seed gate's corpus (oracle-answers.ts).
 * Run it when the fuzz grammar or an oracle version changes, for all seeds or for some (each
 * seed takes a minute or two), with the oracles set:
 * BASH5=… GNU_MAKE=… node --import ./test/support/register-typescript-imports.mjs \
 *   test/support/record-oracle-answers.ts [seed or seed:kind …]
 * The answers of the other corpora stay when the oracle versions and code are the same.
 */

/** The answers of the oracles on the corpora that `only` names (`19`, `19:recipe`), or all. */
function answersOf(oracle: Oracle, only: ReadonlySet<string>): [string, OracleAnswer][] {
  const isNamed = ({ kind, seed }: (typeof CORPORA)[number]): boolean =>
    only.size === 0 || only.has(String(seed)) || only.has(`${seed}:${kind}`);
  return CORPORA.filter(isNamed).flatMap(({ kind, seed, count }) =>
    fuzzCases(kind, seed, count).map((fuzz): [string, OracleAnswer] => {
      const make = kind === "script" ? undefined : oracle.make;
      return [caseKey(fuzz), oraclePrograms(fuzz, { ...oracle, make }) ?? null];
    }),
  );
}

function record(): void {
  if (BASH5 === undefined || MAKE === undefined) {
    throw new Error("set BASH5 to bash 5 and GNU_MAKE to GNU make 4 to record the answers");
  }
  const only = new Set(process.argv.slice(2));
  const source = { versions: oracleVersions(BASH5, MAKE), oracleCode: oracleCodeHash() };
  const recorded = recordedAnswers();
  const isSame = recorded.versions === source.versions && recorded.oracleCode === source.oracleCode;
  const kept = isSame ? recorded.answers : new Map();
  const answers = new Map([...kept, ...answersOf({ bash: BASH5, make: MAKE }, only)]);
  writeFileSync(ANSWERS_PATH, answersText(source, [...answers]));
  process.stdout.write(`recorded ${answers.size} answers of ${source.versions}\n`);
}

record();
