import { appendAll } from "../list-append.js";
import type { Command, Pipeline, Redirect, SimpleCommand } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import {
  environmentFileWrite,
  redirectedEnvFile,
  teeEnvFile,
  WRITE_OPERATORS,
} from "./env-file-writes.js";
import type { Found, Reading } from "./found-invocations.js";
import { textSpan } from "./producer-texts.js";
import { bridgedWord } from "./script-text.js";

/**
 * Where the commands of a reading write a GitHub Actions environment file (rounds 24 and 25):
 * their own redirection (`echo X=1 >> $GITHUB_ENV`), a group's or a loop's (`{ …; } >>
 * $GITHUB_ENV`), a `tee -a "$GITHUB_ENV"` after them in a pipe, or an `exec >> "$GITHUB_ENV"`
 * before them, which sends the output of every later command of its list there. Each write is
 * read by env-file-writes.ts; one it cannot read is unread text, with its here-documents.
 */

const EXEC = "exec";
const NEWLINE = "\n";

/**
 * The lines of a span: a here-document's body is lines of the file, not a script, and read
 * whole as one its `C<<X` line would start a here-document that hides the lines after it.
 */
function lineSpans(text: string, { start, end }: Span): Span[] {
  const lines: Span[] = [];
  for (let at = start; at < end; ) {
    const newline = text.indexOf(NEWLINE, at);
    const lineEnd = newline === -1 || newline > end ? end : newline;
    lines.push({ start: at, end: lineEnd });
    at = lineEnd + 1;
  }
  return lines;
}

/** The spans a command writes from: its own, and each line of its here-documents. */
function writtenSpans(text: string, command: SimpleCommand): Span[] {
  const bodies = command.redirects.flatMap(({ heredoc }) =>
    heredoc?.body === undefined ? [] : lineSpans(text, heredoc.body),
  );
  return [command.span, ...bodies];
}

/**
 * The value a simple command writes to an environment file, if it writes one it reads; a write
 * it cannot read is unread text, whose words that name an old package get steps.
 */
export function envFileValue(
  found: Found,
  reading: Reading,
  command: SimpleCommand,
  words: ShellCommand,
) {
  const file = redirectedEnvFile(reading.script.text, command.redirects) ?? reading.envFile;
  if (file === undefined || isExecRedirect(words)) {
    return undefined;
  }
  const write = environmentFileWrite(words, file, found.envBlocks);
  if (write.kind === "unread") {
    const unread = writtenSpans(reading.script.text, command).map((span) =>
      textSpan(reading.script, span),
    );
    appendAll(
      found.written,
      unread.map((text) => ({ kind: "unread", text }) as const),
    );
  }
  return write.kind === "set" ? write.assignment : undefined;
}

/** Whether a command is a bare `exec` with redirections: it changes where later output goes. */
const isExecRedirect = (words: ShellCommand): boolean =>
  words.length === 1 && words[0]?.value === EXEC;

/**
 * The reading after a command of a list: after a bare `exec` that redirects the output, the
 * later commands write where it sends it, an environment file or another (none to follow).
 */
export function readingAfterExec(reading: Reading, command: Command | undefined): Reading {
  if (command?.kind !== "simple") {
    return reading;
  }
  const words = command.words.map((word) => bridgedWord(reading.script, word));
  const isWrite = command.redirects.some(({ operator }) => WRITE_OPERATORS.has(operator));
  if (!isExecRedirect(words) || !isWrite) {
    return reading;
  }
  return { ...reading, envFile: redirectedEnvFile(reading.script.text, command.redirects) };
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
