import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FuzzCase, FuzzKind } from "./shell-fuzz.js";

/**
 * The answers of bash 5 and GNU make 4 on the fuzz corpus of the seed gate, recorded once
 * (record-oracle-answers.ts), so CI checks the tool against them without starting a shell per
 * case. Each answer is keyed by the case as the grammar wrote it; the dump names the oracle
 * versions that gave it. A change of the grammar or of an oracle version needs a new dump: a
 * case the dump does not hold fails the gate and says so. One test runs the live oracles on a
 * sample and checks them against the dump (oracle-answers.test.ts).
 */

/** The seeds and corpora of the seed gate: the cases of each kind per seed. */
export const SEEDS = [19, 1414, 4444, 5555] as const;
export const KIND_COUNTS: readonly (readonly [FuzzKind, number])[] = [
  ["script", 500],
  ["recipe", 250],
  ["oneshell", 250],
];

/** The programs that the oracles saw a case run, or null when make stopped on it. */
export type OracleAnswer = readonly string[] | null;

/** One test per seed and kind, so each fits its timeout and a failure names its corpus. */
export const CORPORA = SEEDS.flatMap((seed) =>
  KIND_COUNTS.map(([kind, count]) => ({ kind, seed, count })),
);

/** A dump of the answers: the oracle versions, then each case's answer by its key. */
export interface OracleAnswers {
  readonly versions: string;
  readonly answers: ReadonlyMap<string, OracleAnswer>;
}

export const ANSWERS_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "decision-dumps",
  "oracle-answers.jsonl",
);

/** The build platform that bash prints after its version, which the answers do not depend on. */
const PLATFORM_RE = /\s*\([^()]*\)$/;

/** The versions of the oracles, as the dump names them: the first line of each `--version`. */
export function oracleVersions(bash: string, make: string): string {
  const versionOf = (binary: string): string =>
    (spawnSync(binary, ["--version"], { encoding: "utf8" }).stdout.split("\n")[0] ?? "").replace(
      PLATFORM_RE,
      "",
    );
  return `${versionOf(bash)} / ${versionOf(make)}`;
}

/** The key of a case: a hash of all that the oracles read of it. */
export const caseKey = (fuzz: FuzzCase): string =>
  createHash("sha256").update(JSON.stringify(fuzz)).digest("hex").slice(0, 24);

/** The recorded answers; an empty dump when none is recorded yet. */
export function recordedAnswers(): OracleAnswers {
  if (!existsSync(ANSWERS_PATH)) {
    return { versions: "", answers: new Map() };
  }
  const [header = "{}", ...lines] = readFileSync(ANSWERS_PATH, "utf8").trim().split("\n");
  const { versions } = JSON.parse(header) as { versions: string };
  const entries = lines.map((line) => JSON.parse(line) as [string, OracleAnswer]);
  return { versions, answers: new Map(entries) };
}

/** The text of a dump, one JSON line per answer after a header line. */
export const answersText = (versions: string, entries: readonly [string, OracleAnswer][]) =>
  `${[JSON.stringify({ versions }), ...entries.map((entry) => JSON.stringify(entry))].join("\n")}\n`;
