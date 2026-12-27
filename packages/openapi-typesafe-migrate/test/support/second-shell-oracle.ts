import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeOracleBin } from "./oracle-bin.js";

/**
 * A bash 5 oracle for text that reaches a second shell. It keeps bash's own `echo` and
 * `printf`; its PATH holds only the stubs of oracle-bin.ts, where `npx` reports the program it
 * would run. It runs in a fresh folder, so no real program of a case runs.
 */

const ORACLE_TIMEOUT_MS = 5000;
const RAN_RE = /^RAN (.*)$/;
/** The generator by its name, with the marker of `$V` glued to it. */
const GENERATOR_RE = /^openapi-typescript(?:%V%)?$/;

/** The programs that bash runs through `npx` for a shell text, in order. */
export function secondShellPrograms(bash: string, text: string): string[] {
  const folder = mkdtempSync(join(tmpdir(), "second-shell-"));
  try {
    const bin = writeOracleBin(folder, bash);
    const run = spawnSync(bash, ["--norc", "--noprofile", "-c", `exec 3>&1\n${text}`], {
      cwd: folder,
      encoding: "utf8",
      env: { PATH: bin, HOME: folder, LC_ALL: "C", V: "%V%" },
      timeout: ORACLE_TIMEOUT_MS,
    });
    if (run.error !== undefined) {
      throw new Error(`the oracle could not run: ${run.error.message}`);
    }
    return run.stdout.split("\n").flatMap((line) => RAN_RE.exec(line)?.[1] ?? []);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Whether bash runs the generator for a shell text. */
export const secondShellRunsGenerator = (bash: string, text: string): boolean =>
  secondShellPrograms(bash, text).some((program) => GENERATOR_RE.test(program));
