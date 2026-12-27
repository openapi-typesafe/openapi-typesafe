import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  FLAG_RENAMES,
  GENERATOR_COMMAND,
  MIGRATED_GENERATOR_COMMAND,
} from "../../src/domain/package-names.js";

/**
 * A bash that runs scripts in a folder whose `npx` prints its arguments, so a test compares the
 * argv the generator gets before and after the migration. The folder holds `files` too: a file
 * that a script sources or reads, in its own folder where the name has one; a file that starts
 * with `#!` runs (a program the folder, which is PATH, gives).
 */

const FIELD = "\u001f";

/** What a run gives the script: its environment and its positional parameters. */
export interface ShellRun {
  readonly environment?: Readonly<Record<string, string>>;
  readonly parameters?: readonly string[];
}

export interface ArgvRunner {
  /** The arguments each `npx` of the script got, in order. */
  readonly run: (text: string, given?: ShellRun) => string[];
  readonly close: () => void;
}

export function argvRunner(bash: string, files: Readonly<Record<string, string>>): ArgvRunner {
  const folder = mkdtempSync(join(tmpdir(), "shell-argv-"));
  const stub = join(folder, "npx");
  writeFileSync(stub, `#!${bash}\nprintf '%s\\037' "$@"\n`);
  chmodSync(stub, 0o755);
  symlinkSync(bash, join(folder, "bash"));
  symlinkSync(bash, join(folder, "sh"));
  // `env NAME=value program …`, the one form the scripts use, without the host's `env`.
  const env = join(folder, "env");
  writeFileSync(env, `#!${bash}\nwhile [[ $1 == *=* ]]; do export "$1"; shift; done\nexec "$@"\n`);
  chmodSync(env, 0o755);
  for (const [name, text] of Object.entries(files)) {
    if (name.includes("/")) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
    }
    writeFileSync(join(folder, name), text);
    if (text.startsWith("#!")) {
      chmodSync(join(folder, name), 0o755);
    }
  }
  const run = (text: string, given: ShellRun = {}) => {
    const result = spawnSync(bash, ["-s", "--", ...(given.parameters ?? [])], {
      input: text,
      encoding: "utf8",
      cwd: folder,
      env: { PATH: folder, ...given.environment },
    });
    return result.stdout.split(FIELD).slice(0, -1);
  };
  return { run, close: () => rmSync(folder, { recursive: true, force: true }) };
}

/** An argument as the migration renames it: the generator's name and its old flags. */
export const renamedArgument = (argument: string): string =>
  argument === GENERATOR_COMMAND
    ? MIGRATED_GENERATOR_COMMAND
    : (FLAG_RENAMES.get(argument) ?? argument);
