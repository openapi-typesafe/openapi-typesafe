import { spawnSync } from "node:child_process";

/**
 * GNU bash 5 for the differential tests of the shell readers (ADR-048). macOS ships bash 3.2,
 * which reads a `case` inside `$(…)` wrongly, so it is never an oracle: without bash 5 each test
 * that needs it is skipped with the reason (`bash5For`), and the skip is counted. `BASH5` names
 * the binary (scripts/build-shell-oracles.sh builds the pinned 5.3); a `bash` on the PATH is not
 * used, so a run checks against the pinned version or says that it did not. With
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
  const named = process.env.BASH5;
  const binary = named === undefined ? undefined : resolveBash(named);
  const version =
    binary === undefined ? undefined : spawnSync(binary, ["--version"], { encoding: "utf8" });
  return version?.status === 0 && BASH_5_RE.test(version.stdout) ? binary : undefined;
}

export const BASH5 = bash5();

/** Whether the run must have every shell oracle (the CI job that builds them). */
export const ARE_ORACLES_REQUIRED = process.env.REQUIRE_SHELL_ORACLES === "1";

const MISSING_BASH5 =
  process.env.BASH5 === undefined
    ? "no bash oracle: BASH5 is not set. Set it to GNU bash 5 or later " +
      "(scripts/build-shell-oracles.sh builds the pinned version)."
    : `no bash oracle: "${process.env.BASH5}" is not GNU bash 5 or later.`;

if (BASH5 === undefined && ARE_ORACLES_REQUIRED) {
  throw new Error(MISSING_BASH5);
}

/** The part of a test context that skips the test, with a note that the report shows. */
export interface Skipper {
  readonly skip: (note: string) => never;
}

/** What `bash -n` says when a text ends inside an opener or a here-document. */
export const BASH_UNCLOSED_RE =
  /unexpected EOF while looking for matching|here-document at line \d+ delimited/;

/**
 * Whether `bash -n` rejects `text`, so bash runs none of it: at its end looking for a close, or
 * at a syntax error on the way that an unclosed opener leads to (`A=(x` inside an array list).
 */
export function isRejectedByBash(bash: string, text: string): boolean {
  return spawnSync(bash, ["-n"], { input: text, encoding: "utf8" }).status !== 0;
}

/** The bash 5 oracle, or a skip of the test that says why there is none. */
export const bash5For = (context: Skipper): string => BASH5 ?? context.skip(MISSING_BASH5);
