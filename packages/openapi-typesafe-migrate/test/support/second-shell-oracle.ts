import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A bash 5 oracle for text that reaches a second shell. It keeps bash's own `echo` and
 * `printf`, and its launchers report the program they would run. It runs in a fresh folder with
 * no PATH, so no real program runs.
 */

/**
 * The second shells of an oracle, as functions of the bash that runs it: a shell runs the text
 * of `-c` (`-ec` too), or its input (with `-s`, `-xs`, or options only), and no script file;
 * `sudo` and `env` run their command, `tee` passes its input on, and `cat` its input, or nothing
 * for files. bash's own `echo` and `printf` write what they write.
 */
export const SECOND_SHELL_STUBS = [
  'sh() { while [ $# -gt 0 ]; do case $1 in -c|-[a-z]*c*) eval "$2"; return;;' +
    " -s|-[a-z]*s*) break;; -o|+o) shift 2;; [-+]*) shift;; *) return 127;; esac; done;" +
    ' eval "$(cat)"; }',
  'bash() { sh "$@"; }',
  'sudo() { "$@"; }',
  'env() { "$@"; }',
  "tee() { cat; }",
  "cat() { local l; for l; do case $l in -*) ;; *) return 0;; esac; done;" +
    ' while IFS= read -r l || [ -n "$l" ]; do printf "%s\\n" "$l"; done; }',
];

const PREAMBLE = [
  'ran() { printf "RAN %s\\n" "$1" >&3; }',
  'npx() { ran "$1"; }',
  ...SECOND_SHELL_STUBS,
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
