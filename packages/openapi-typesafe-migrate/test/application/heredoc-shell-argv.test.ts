import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  FLAG_RENAMES,
  GENERATOR_COMMAND,
  MIGRATED_GENERATOR_COMMAND,
} from "../../src/domain/package-names.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";
import { BASH5, bash5For } from "../support/bash-oracle.js";

/**
 * Here-documents and here-strings that a shell runs as its script, also past a launcher or a
 * `cat` or `tee` in a pipe. One rule decides which shell reads its input as a script
 * (second-shells.ts `readsScriptInput`); a second, narrower copy once left `sudo sh <<EOF`,
 * `bash -s a b <<EOF` and `cat <<EOF | sudo sh` silent. Bash 5 runs each script before and
 * after the migration: the generator gets the renamed argv, or a step keeps the old one. A
 * program that changes what it reads (`sed`, `tr`, `cat -n`) writes a text the tool does not
 * model: a shell after it gives a step, never a rename (review of the simplification, hd2.json).
 */

const FIELD = "\u001f";
const COMMAND = `npx ${GENERATOR_COMMAND} a.yaml -it`;
/** Programs the scripts run besides bash and npx, from the system. */
const SYSTEM_PROGRAMS = [
  "/usr/bin/env",
  "/bin/cat",
  "/usr/bin/tee",
  "/usr/bin/sed",
  "/usr/bin/tr",
  "/usr/bin/xargs",
];
/** A `sudo` that runs its command, or a shell that reads its input when it has none (`-s`). */
const SUDO = [
  'while [ $# -gt 0 ]; do case "$1" in -u|-g) shift 2;; -*) shift;; *) break;; esac; done',
  "[ $# -eq 0 ] && exec bash",
  'exec "$@"',
].join("\n");

const renamed = (argument: string): string =>
  argument === GENERATOR_COMMAND
    ? MIGRATED_GENERATOR_COMMAND
    : (FLAG_RENAMES.get(argument) ?? argument);

/** Runs scripts with a `npx` that prints its arguments, and `sudo` (above). */
function argvRunner(bash: string) {
  const folder = mkdtempSync(join(tmpdir(), "heredoc-argv-"));
  writeFileSync(join(folder, "npx"), `#!${bash}\nprintf '%s\\037' "$@"\n`);
  writeFileSync(join(folder, "sudo"), `#!${bash}\n${SUDO}\n`);
  chmodSync(join(folder, "npx"), 0o755);
  chmodSync(join(folder, "sudo"), 0o755);
  for (const name of ["bash", "sh"]) {
    symlinkSync(bash, join(folder, name));
  }
  for (const program of SYSTEM_PROGRAMS) {
    symlinkSync(program, join(folder, program.split("/").at(-1) as string));
  }
  const run = (text: string): readonly string[] | undefined => {
    const result = spawnSync(bash, ["-s"], {
      input: text,
      cwd: folder,
      encoding: "utf8",
      env: { PATH: folder },
    });
    return result.stdout === "" ? undefined : result.stdout.split(FIELD).slice(0, -1);
  };
  return { run, close: () => rmSync(folder, { recursive: true, force: true }) };
}

const SCRIPTS = [
  `sh <<EOF\n${COMMAND}\nEOF\n`,
  `sh <<'EOF'\n${COMMAND}\nEOF\n`,
  `sudo sh <<EOF\n${COMMAND}\nEOF\n`,
  `sudo sh <<'EOF'\n${COMMAND}\nEOF\n`,
  `env sh <<EOF\n${COMMAND}\nEOF\n`,
  `bash -s a b <<EOF\n${COMMAND}\nEOF\n`,
  `source /dev/stdin <<EOF\n${COMMAND}\nEOF\n`,
  `cat <<EOF | sudo sh\n${COMMAND}\nEOF\n`,
  `cat - <<EOF | sh\n${COMMAND}\nEOF\n`,
  `tee <<EOF | sh\n${COMMAND}\nEOF\n`,
  `echo x | tee <<EOF | sh\n${COMMAND}\nEOF\n`,
  `sh <<< "${COMMAND}"\n`,
  `sudo sh <<< '${COMMAND}'\n`,
  `env sh <<< "${COMMAND}"\n`,
  `bash -s a b <<< "${COMMAND}"\n`,
  `sudo -s <<EOF\n${COMMAND}\nEOF\n`,
  `sudo -i <<EOF\n${COMMAND}\nEOF\n`,
  `sudo -u x -s <<< "${COMMAND}"\n`,
  `cat <<< "${COMMAND}" | sh\n`,
  `tee -a log <<< "${COMMAND}" | sudo sh\n`,
  `cat -u -- <<EOF | sh\n${COMMAND}\nEOF\n`,
  `echo "${COMMAND}" | cat -v | sh\n`,
];

/** Programs that change their input before a shell reads it: each gives a step. */
const CHANGED = [
  `sed s/x/y/ <<EOF | sh\n${COMMAND}\nEOF\n`,
  `sed -n p <<EOF | sh\n${COMMAND}\nEOF\n`,
  `tr a a <<EOF | sh\n${COMMAND}\nEOF\n`,
  `tr a a <<< "${COMMAND}" | sh\n`,
  `cat -n <<EOF | sh\n${COMMAND}\nEOF\n`,
  `cat -s <<EOF | sh\n${COMMAND}\nEOF\n`,
  // `xargs` gives its input to `sh` as arguments, not as a script (pt.json pt-xargs0).
  `xargs -0 sh <<EOF\n${COMMAND}\nEOF\n`,
];

describe("here-documents and here-strings a shell runs, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5);
  afterAll(() => runner?.close());

  it.for(SCRIPTS)("%j runs the renamed argv, or a step keeps the old", (text, context) => {
    bash5For(context);
    // bash5For skips the test without BASH5, so the runner of BASH5 is there.
    const run = (runner as ReturnType<typeof argvRunner>).run;
    const migrated = migrateCommandLines(text, "gen.sh");
    const [before, after] = [run(text), run(migrated.text)];
    const expected = before?.map(renamed);

    expect(before?.[0]).toBe(GENERATOR_COMMAND);
    expect(migrated.manualSteps.length > 0 || after?.join(FIELD) === expected?.join(FIELD)).toBe(
      true,
    );
    after?.forEach((argument, index) => {
      expect([before?.[index], expected?.[index]]).toContain(argument);
    });
  });
});

describe("a program that changes a here-document before a shell, against bash 5", () => {
  const runner = BASH5 === undefined ? undefined : argvRunner(BASH5);
  afterAll(() => runner?.close());

  it.for(CHANGED)("%j gives a step and keeps the argv bash runs", (text, context) => {
    bash5For(context);
    const run = (runner as ReturnType<typeof argvRunner>).run;
    const migrated = migrateCommandLines(text, "gen.sh");

    expect(migrated.manualSteps.length).toBeGreaterThan(0);
    expect(run(migrated.text)).toEqual(run(text));
  });
});
