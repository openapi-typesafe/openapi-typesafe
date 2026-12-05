import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FuzzCase, FuzzKind } from "./shell-fuzz.js";

/**
 * The answers of bash 5 and GNU make 4 on the fuzz corpus of the seed gate, recorded once
 * (record-oracle-answers.ts), so CI checks the tool against them without starting a shell per
 * case. Each answer is keyed by the case as the grammar wrote it. The dump names the oracle
 * versions that gave it and a hash of the code that turns a run into an answer, and the gate
 * checks both: a dump of other code, or a case it does not hold, fails the gate and says how to
 * record it again. A rotating sample is checked against the live oracles
 * (oracle-answers.test.ts).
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

/** What a dump was recorded with: the oracle versions and the hash of the oracle code. */
export interface OracleSource {
  readonly versions: string;
  readonly oracleCode: string;
}

/** A dump of the answers: what it was recorded with, then each case's answer by its key. */
export interface OracleAnswers extends OracleSource {
  readonly answers: ReadonlyMap<string, OracleAnswer>;
}

const SUPPORT = dirname(fileURLToPath(import.meta.url));
export const ANSWERS_PATH = join(SUPPORT, "decision-dumps", "oracle-answers.jsonl");

/**
 * The files whose code shapes an answer: the runs and how their output is read
 * (shell-fuzz-oracle.ts, `ranPrograms`), the programs of the oracle's PATH, the generator's
 * name, and the mask that the oracle marks expansions with.
 */
const ORACLE_CODE_FILES = [
  join(SUPPORT, "shell-fuzz-oracle.ts"),
  join(SUPPORT, "oracle-bin.ts"),
  join(SUPPORT, "shell-grammar.ts"),
  join(SUPPORT, "..", "..", "src", "domain", "expansion-masks.ts"),
];

const CARRIAGE_RETURN_LINE_BREAK_RE = /\r\n/g;
const LINE_BREAK = "\n";

/**
 * A hash of the texts of code. Line endings are made LF first: a checkout with
 * `core.autocrlf` writes CRLF, and the same code must give the same hash there.
 */
export function codeHash(texts: readonly string[]): string {
  const hash = createHash("sha256");
  for (const text of texts) {
    hash.update(text.replace(CARRIAGE_RETURN_LINE_BREAK_RE, LINE_BREAK));
  }
  return hash.digest("hex").slice(0, 24);
}

/** A hash of the oracle code, which the dump must have been recorded with. */
export const oracleCodeHash = (): string =>
  codeHash(ORACLE_CODE_FILES.map((path) => readFileSync(path, "utf8")));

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
    return { versions: "", oracleCode: "", answers: new Map() };
  }
  const [header = "{}", ...lines] = readFileSync(ANSWERS_PATH, "utf8").trim().split("\n");
  const { versions = "", oracleCode = "" } = JSON.parse(header) as Partial<OracleSource>;
  const entries = lines.map((line) => JSON.parse(line) as [string, OracleAnswer]);
  return { versions, oracleCode, answers: new Map(entries) };
}

/** The text of a dump, one JSON line per answer after a header line. */
export const answersText = (source: OracleSource, entries: readonly [string, OracleAnswer][]) =>
  `${[JSON.stringify(source), ...entries.map((entry) => JSON.stringify(entry))].join("\n")}\n`;
