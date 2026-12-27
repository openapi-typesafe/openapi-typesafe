import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { writeOracleBin } from "./oracle-bin.js";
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
 * The programs of the oracle's PATH besides those of oracle-bin.ts: the commands that
 * substitutions run give a marker between `%`, and so does `$V` (an exported variable), so an
 * expansion is seen in the program it is part of. Each is a process of its own: no case can
 * change them, and a second shell has them too. `v` and `V` are one file where names ignore case
 * (macOS), so both give the same marker: the answers are then the same on every system.
 */
const MARKERS = {
  foo: ":",
  bar: ":",
  b: "printf %%b%%",
  v: "printf %%V%%",
  V: "printf %%V%%",
  npm: "printf %%npm%%",
};
const MARKED_VARIABLE = "%pV%";
const MISSING_RE = /: line \d+: (.*): (?:command not found|No such file or directory)$/;
const RAN_RE = /^RAN (.*)$/;
/**
 * A stop for a hung oracle run only: a case runs in well under a second on an idle machine, but
 * at a load of 40 on ten cores (2026-12-05) one passed 5 s and stopped the whole seed 19 gate.
 */
const ORACLE_TIMEOUT_MS = 60_000;
/** A CR before a line end: the tool reads CR LF as a line end, as make and Windows editors do. */
const CARRIAGE_RETURN_RE = /\r$/;

/**
 * A launcher's package with its version left out: `npx openapi-typescript@7` runs the generator.
 * A path has no version (`npx ./bin/openapi-typescript@7` names a file), nor a Windows one.
 */
const VERSION_RE = /^([^/\\]+)@[^/@\\]*$/;

/** The programs that a run reports: launched ones on fd 3, missing ones on stderr. */
function ranPrograms(output: string, errors: string): string[] {
  const launched = output
    .split("\n")
    .flatMap((line) => RAN_RE.exec(line)?.[1] ?? [])
    // A Windows folder is a path first, so its program has no version either.
    .map((program) => windowsRead(program).replace(VERSION_RE, "$1"));
  const missing = errors.split("\n").flatMap((line) => MISSING_RE.exec(line)?.[1] ?? []);
  return [...launched, ...missing].map((program) => program.replace(CARRIAGE_RETURN_RE, ""));
}

/** A folder with the case's file, the oracle's PATH and its shell; the caller removes it. */
function oracleFolder(fuzz: FuzzCase, bash: string) {
  const folder = mkdtempSync(join(tmpdir(), "shell-fuzz-"));
  mkdirSync(dirname(join(folder, fuzz.path)), { recursive: true });
  writeFileSync(join(folder, fuzz.path), fuzz.text);
  const bin = writeOracleBin(folder, bash, MARKERS);
  const shell = join(folder, "oracle-shell");
  // Make runs a recipe line as `$SHELL -c line`, and a script runs as `shell -c text`.
  writeFileSync(shell, `#!${bash}\nexec 3>&1\nexec ${bash} --norc --noprofile -c "\${@: -1}"\n`);
  chmodSync(shell, 0o755);
  return { folder, shell, bin };
}

/**
 * Make's message for a file it cannot read (`*** missing separator.  Stop.`): such a file has
 * no programs to compare with, as make runs none of it.
 */
const MAKE_STOP_RE = /\*\*\* .*Stop\.$/m;

/** The output of each run of a case: its scripts in bash, or its Makefile in make. */
function oracleRuns(fuzz: FuzzCase, oracle: Oracle, place: ReturnType<typeof oracleFolder>) {
  const { folder, shell, bin } = place;
  const env = { PATH: bin, HOME: folder, LC_ALL: "C", V: MARKED_VARIABLE };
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
  const place = oracleFolder(fuzz, oracle.bash);
  try {
    const runs = oracleRuns(fuzz, oracle, place);
    const failed = runs?.find((run) => run.error !== undefined);
    if (failed?.error !== undefined) {
      throw new Error(`the oracle could not run: ${failed.error.message}`);
    }
    if (runs === undefined || runs.some((run) => MAKE_STOP_RE.test(run.stderr))) {
      return undefined;
    }
    return runs.flatMap((run) => ranPrograms(run.stdout, run.stderr));
  } finally {
    rmSync(place.folder, { recursive: true, force: true });
  }
}

/**
 * The Windows folders of the grammar (WINDOWS_PREFIXES) as bash gives them: unquoted, bash drops
 * each `\`; quoted, it keeps them. Where cmd.exe or PowerShell runs the text the tool reads such
 * a word with `\` as a separator and renames it; elsewhere it gives a step (program-paths.ts).
 * The oracle reads the program as the generator either way, so a missed name is caught, and a
 * step, which is never wrong, keeps every property.
 */
const WINDOWS_FOLDERS: readonly (readonly [RegExp, string])[] = [
  [/^node_modules\\?\.bin\\?/, "node_modules/.bin/"],
  [/^C:\\?tools\\?/, "C:/tools/"],
];
/** A Windows suffix, which cmd.exe finds by itself: `openapi-typescript.cmd` is the generator. */
const WINDOWS_SUFFIX_RE = /\.(?:cmd|exe)$/;

const windowsRead = (program: string): string =>
  WINDOWS_FOLDERS.reduce((path, [folder, to]) => path.replace(folder, to), program);
const basename = (program: string): string =>
  (windowsRead(program).split("/").at(-1) ?? "").replace(WINDOWS_SUFFIX_RE, "");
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
    if (!isWholeWordIn(fuzz.text, word)) {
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
