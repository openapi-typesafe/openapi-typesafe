import type { Pipeline, Redirect, SimpleCommand } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { environmentFileAssignment, redirectedEnvFile, teeEnvFile } from "./env-file-writes.js";
import type { Found, Reading } from "./found-invocations.js";

/**
 * Where the commands of a reading write a GitHub Actions environment file (round 24): their own
 * redirection (`echo X=1 >> $GITHUB_ENV`), a group's or a loop's (`{ …; } >> $GITHUB_ENV`), or
 * a `tee -a "$GITHUB_ENV"` after them in a pipe. Each write is read by env-file-writes.ts.
 */

/** The value a simple command writes to an environment file, if it writes one it reads. */
export function envFileValue(
  found: Found,
  reading: Reading,
  command: SimpleCommand,
  words: ShellCommand,
) {
  const file = redirectedEnvFile(reading.script.text, command.redirects) ?? reading.envFile;
  return file === undefined ? undefined : environmentFileAssignment(words, file, found.envBlocks);
}

/** The environment file the lists of a compound command write: its own, or the outer one. */
export const compoundEnvFile = (reading: Reading, redirects: readonly Redirect[]) =>
  redirectedEnvFile(reading.script.text, redirects) ?? reading.envFile;

/** The environment file a pipe stage writes through a `tee` after it, as a reading field. */
export function stageEnvFile(reading: Reading, pipeline: Pipeline, index: number) {
  const next = pipeline.commands[index + 1];
  const file = teeEnvFile(reading.script.text, next?.kind === "simple" ? next : undefined);
  return file === undefined ? {} : { envFile: file };
}
