import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A bash 5 oracle for text that `echo` or `printf` hands to a second shell. The fuzz oracle
 * (shell-fuzz-oracle.ts) replaces `echo` with a marker, so it cannot show what echo writes;
 * this one keeps bash's own `echo` and `printf`, and its launchers report the program they
 * would run. It runs in a fresh folder with no PATH, so no real program runs.
 */

const PREAMBLE = [
  'ran() { printf "RAN %s\\n" "$1" >&3; }',
  'npx() { ran "$1"; }',
  'sh() { if [ "$1" = -c ]; then eval "$2"; else eval "$(cat)"; fi; }',
  'bash() { sh "$@"; }',
  'cat() { local l; while IFS= read -r l || [ -n "$l" ]; do printf "%s\\n" "$l"; done; }',
  "V=%V%",
].join("\n");
const ORACLE_TIMEOUT_MS = 5000;
const RAN_RE = /^RAN (.*)$/;
/** The generator by its name, with the marker of `$V` glued to it. */
const GENERATOR_RE = /^openapi-typescript(?:%V%)?$/;

/** Whether bash runs the generator for a shell text. */
export function secondShellRunsGenerator(bash: string, text: string): boolean {
  const folder = mkdtempSync(join(tmpdir(), "second-shell-"));
  try {
    const script = `exec 3>&1\n${PREAMBLE}\n${text}`;
    const run = spawnSync(bash, ["--norc", "--noprofile", "-c", script], {
      cwd: folder,
      encoding: "utf8",
      env: { PATH: "/nonexistent", HOME: folder, LC_ALL: "C" },
      timeout: ORACLE_TIMEOUT_MS,
    });
    if (run.error !== undefined) {
      throw new Error(`the oracle could not run: ${run.error.message}`);
    }
    return run.stdout
      .split("\n")
      .flatMap((line) => RAN_RE.exec(line)?.[1] ?? [])
      .some((program) => GENERATOR_RE.test(program));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
