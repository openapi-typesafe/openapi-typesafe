import { spawnSync } from "node:child_process";

/**
 * GNU bash 5 for the differential tests of the shell readers (ADR-048). macOS ships bash 3.2,
 * which reads a `case` inside `$(…)` wrongly, so it is no oracle: without bash 5 the bash cases
 * are skipped and say why. `BASH5` names the binary (scripts/build-shell-oracles.sh builds the
 * pinned one); otherwise the `bash` on the PATH is used when it is bash 5 or later. With
 * `REQUIRE_SHELL_ORACLES=1` (the shell-oracles CI job) a missing oracle fails the run instead.
 */

const BASH_5_RE = /^GNU bash, version ([5-9]|\d{2,})\./;

/**
 * The absolute path of a bash, from the `$BASH` it sets, or undefined when it does not run. The
 * oracle writes it into a `#!` line, which takes no name to look up on the PATH.
 */
export function resolveBash(binary: string): string | undefined {
  const run = spawnSync(binary, ["-c", 'printf %s "$BASH"'], { encoding: "utf8" });
  return run.status === 0 && run.stdout.startsWith("/") ? run.stdout : undefined;
}

/** The bash 5 binary to compare with, or undefined when there is none. */
function bash5(): string | undefined {
  const binary = resolveBash(process.env.BASH5 ?? "bash");
  const version =
    binary === undefined ? undefined : spawnSync(binary, ["--version"], { encoding: "utf8" });
  return version?.status === 0 && BASH_5_RE.test(version.stdout) ? binary : undefined;
}

export const BASH5 = bash5();

/** Whether the run must have every shell oracle (the CI job that builds them). */
export const ARE_ORACLES_REQUIRED = process.env.REQUIRE_SHELL_ORACLES === "1";

if (BASH5 === undefined) {
  const message =
    `bash oracle skipped: "${process.env.BASH5 ?? "bash"}" is not GNU bash 5 or later. ` +
    "Set BASH5 to one (scripts/build-shell-oracles.sh builds the pinned version).";
  if (ARE_ORACLES_REQUIRED) {
    throw new Error(message);
  }
  process.stderr.write(`${message}\n`);
}
