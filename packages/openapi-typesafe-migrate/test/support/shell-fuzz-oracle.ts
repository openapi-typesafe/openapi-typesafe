import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { EXPANSION_MASK } from "../../src/domain/expansion-masks.js";
import type { FuzzCase } from "./shell-fuzz.js";
import { GENERATOR } from "./shell-grammar.js";

/**
 * The oracle of the differential fuzz (shell-fuzz.ts): real bash, and for a Makefile real GNU
 * make, decide which programs the file of a case runs. Make runs each recipe line with a bash
 * that defines the launchers and the commands of substitutions as functions, with no PATH, so no
 * command of the case runs; a launcher or a missing program tells what would have run. A file
 * that no make reads is run as the tool that reads it would run it (`FuzzCase.scripts`). The
 * tool must then:
 *
 * - report or rename a file that runs the generator (`openapi-typescript`, by name or by path),
 *   so it misses none silently; a name glued to an expansion's marker (`%V%openapi-typescript`,
 *   `openapi-typescript%V%`) may be the generator, so it needs a step too;
 * - rename only a file that runs the generator by a name or path written plainly;
 * - name in each step a word that is a slice of the file, with no mask of its own.
 */

/** What the tool did with the file of a case. */
export interface ToolResult {
  readonly isRenamed: boolean;
  readonly words: readonly string[];
  readonly stepCount: number;
  /** Whether the tool stopped with an error instead of migrating the project. */
  readonly isFailed?: boolean;
}

/** The binaries of the oracle: a bash, and GNU make for the Makefile cases. */
export interface Oracle {
  readonly bash: string;
  readonly make: string | undefined;
}

/**
 * The functions of the oracle's shell: the launchers report the program they would run on fd 3,
 * a `-c` shell runs its text and a piped `sh` its input, and the commands that substitutions run,
 * and the variables they read, give a marker between `%`, so an expansion is seen in the program
 * it is part of.
 */
const PREAMBLE = [
  'ran() { printf "\\nRAN %s\\n" "$1" >&3; }',
  'npx() { ran "$1"; }',
  'pnpm() { [ "$1" = exec ] && shift; ran "$1"; }',
  'chronic() { "$@"; }',
  'sh() { if [ "$1" = -c ]; then eval "$2"; else eval "$(cat)"; fi; }',
  'foo() { :; }; bar() { :; }; echo() { printf "%%e%%\\n"; }',
  'cat() { local l; while IFS= read -r l || [ -n "$l" ]; do printf "%s\\n" "$l"; done; }',
  "v() { printf %%v%%; }; V() { printf %%V%%; }; npm() { printf %%npm%%; }",
  "V=%pV%",
].join("\n");
const MISSING_RE = /: line \d+: (.*): (?:command not found|No such file or directory)$/;
const RAN_RE = /^RAN (.*)$/;
const ORACLE_TIMEOUT_MS = 5000;
/** A CR before a line end: the tool reads CR LF as a line end, as make and Windows editors do. */
const CARRIAGE_RETURN_RE = /\r$/;

/**
 * A launcher's package with its version left out: `npx openapi-typescript@7` runs the generator.
 * A path has no version (`npx ./bin/openapi-typescript@7` names a file).
 */
const VERSION_RE = /^([^/]+)@[^/@]*$/;

/** The programs that a run reports: launched ones on fd 3, missing ones on stderr. */
function ranPrograms(output: string, errors: string): string[] {
  const launched = output
    .split("\n")
    .flatMap((line) => RAN_RE.exec(line)?.[1] ?? [])
    .map((program) => program.replace(VERSION_RE, "$1"));
  const missing = errors.split("\n").flatMap((line) => MISSING_RE.exec(line)?.[1] ?? []);
  return [...launched, ...missing].map((program) => program.replace(CARRIAGE_RETURN_RE, ""));
}

/** A folder with the case's file and the oracle's shell; the caller removes it. */
function oracleFolder(fuzz: FuzzCase, bash: string): { folder: string; shell: string } {
  const folder = mkdtempSync(join(tmpdir(), "shell-fuzz-"));
  mkdirSync(dirname(join(folder, fuzz.path)), { recursive: true });
  writeFileSync(join(folder, fuzz.path), fuzz.text);
  const shell = join(folder, "oracle-shell");
  const run = `exec 3>&1; ${PREAMBLE.replaceAll("'", "'\\''")}`;
  writeFileSync(shell, `#!${bash}\nexec ${bash} --norc --noprofile -c '${run}'$'\\n'"\${@: -1}"\n`);
  chmodSync(shell, 0o755);
  return { folder, shell };
}

/**
 * Make's message for a file it cannot read (`*** missing separator.  Stop.`): such a file has
 * no programs to compare with, as make runs none of it.
 */
const MAKE_STOP_RE = /\*\*\* .*Stop\.$/m;

/** The output of each run of a case: its scripts in bash, or its Makefile in make. */
function oracleRuns(fuzz: FuzzCase, oracle: Oracle, folder: string, shell: string) {
  const env = { PATH: "/nonexistent", HOME: folder, LC_ALL: "C" };
  const options = { cwd: folder, encoding: "utf8" as const, env, timeout: ORACLE_TIMEOUT_MS };
  if (fuzz.scripts !== undefined) {
    return fuzz.scripts.map((script) => spawnSync(shell, ["-c", script], options));
  }
  return oracle.make === undefined
    ? undefined
    : [spawnSync(oracle.make, ["-i", "-s", `SHELL=${shell}`, "gen"], options)];
}

/**
 * The programs the case's file runs, by real bash and GNU make, or undefined when there is no
 * make for a Makefile or make cannot read the file.
 */
export function oraclePrograms(fuzz: FuzzCase, oracle: Oracle): string[] | undefined {
  const { folder, shell } = oracleFolder(fuzz, oracle.bash);
  try {
    const runs = oracleRuns(fuzz, oracle, folder, shell);
    const failed = runs?.find((run) => run.error !== undefined);
    if (failed?.error !== undefined) {
      throw new Error(`the oracle could not run: ${failed.error.message}`);
    }
    if (runs === undefined || runs.some((run) => MAKE_STOP_RE.test(run.stderr))) {
      return undefined;
    }
    return runs.flatMap((run) => ranPrograms(run.stdout, run.stderr));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const basename = (program: string): string => program.split("/").at(-1) ?? "";
/** The markers that the oracle's substitutions and variables print. */
const MARKER_RE = /%[^%/]*%/g;
/** A program whose name is written plainly: no expansion's marker and no quote. */
const isPlain = (program: string): boolean => !/[%"']/.test(program);
/** Whether a program is the generator, by its name alone or with markers glued to it. */
const isGenerator = (program: string): boolean =>
  basename(program).replace(MARKER_RE, "") === GENERATOR;

/** The broken properties of one case, given what the oracle says and what the tool did. */
export function brokenProperties(
  fuzz: FuzzCase,
  programs: readonly string[],
  tool: ToolResult,
): string[] {
  const generators = programs.filter(isGenerator);
  const broken: string[] = tool.isFailed === true ? ["the tool failed"] : [];
  if (generators.length > 0 && !tool.isRenamed && tool.stepCount === 0) {
    broken.push(`silent miss: runs ${generators.join(", ")}`);
  }
  if (tool.isRenamed && !generators.some(isPlain)) {
    broken.push(`false rename: runs ${programs.join(", ") || "nothing"}`);
  }
  for (const word of tool.words) {
    if (!isWholeWordIn(fuzz.text, word) || word.includes(EXPANSION_MASK)) {
      broken.push(`step word is no whole word of the file: ${JSON.stringify(word)}`);
    }
  }
  return broken;
}

/**
 * What may stand before or after a whole word: the text's ends, a blank, an operator, or the
 * quote of a quoted command line whose own words a step names (`npx 'openapi-typescript$(V)'`).
 */
const WORD_EDGE_RE = /^[\s;&|(){}'"`]?$/;

/**
 * Whether `word` is written in `text` as a whole word. A part of a word is a substring too
 * (`$$(B)openapi-typescript` of `$$$$(B)openapi-typescript`), which a substring check passed.
 */
function isWholeWordIn(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    const before = text[at - 1] ?? "";
    const after = text[at + word.length] ?? "";
    if (WORD_EDGE_RE.test(before) && WORD_EDGE_RE.test(after)) {
      return true;
    }
  }
  return false;
}
