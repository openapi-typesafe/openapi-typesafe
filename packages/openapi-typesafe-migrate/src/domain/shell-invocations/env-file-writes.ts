import { commandRoles } from "../command-roles.js";
import type { ShellAssignment } from "../shell-assignments.js";
import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { ShellCommand } from "../shell-word-parts.js";

/**
 * A line that `echo` writes to a GitHub Actions environment file (round 23): `echo "C=npx …" >>
 * "$GITHUB_ENV"` sets C for the later steps, and `>> "$GITHUB_OUTPUT"` sets a step output, as
 * `export C="npx …"` would. So the line is read as that assignment, where it is written, and
 * its value is renamed there (github-env-ops.ts reads what the later steps get). Round 21 made
 * what `echo` writes text, which left these values with no reader.
 */

const ECHO = "echo";
/**
 * A redirect of the output to an environment file, right after the command's words. Sticky, so
 * it is tried at the end of the words only, with no copy of the rest of the text.
 */
const ENVIRONMENT_FILE_REDIRECT_RE =
  /[ \t]*1?>>?[ \t]*(["']?)\$(?:GITHUB_(?:ENV|OUTPUT)|\{GITHUB_(?:ENV|OUTPUT)\})\1(?![\w])/y;

/** Whether the environment file redirect starts at `at`. */
function isRedirectAt(text: string, at: number): boolean {
  ENVIRONMENT_FILE_REDIRECT_RE.lastIndex = at;
  return ENVIRONMENT_FILE_REDIRECT_RE.test(text);
}
/** The `NAME=` a written line starts with, as written: in quotes or not. */
const WRITTEN_NAME_RE = /^["']?([A-Za-z_][A-Za-z0-9_-]*)=/;

/**
 * The assignment that the one argument of an `echo` redirected to an environment file writes,
 * or undefined for any other command.
 */
export function environmentFileAssignment(
  text: string,
  words: readonly LexedWord[],
  command: ShellCommand,
): ShellAssignment | undefined {
  const program = commandRoles(command).program;
  const [word, ...rest] = command.slice((program ?? command.length) + 1);
  const lexed = words[command.length - 1];
  const isWrite =
    program !== undefined &&
    command[program]?.value === ECHO &&
    word !== undefined &&
    rest.length === 0 &&
    lexed !== undefined &&
    isRedirectAt(text, lexed.span.end);
  const name = isWrite ? WRITTEN_NAME_RE.exec(word.raw)?.[1] : undefined;
  if (word === undefined || name === undefined) {
    return undefined;
  }
  const head = word.raw.indexOf("=") + 1;
  return { name, value: word.value.slice(name.length + 1), word, isAppend: false, head };
}
