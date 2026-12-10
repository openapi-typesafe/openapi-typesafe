import { commandRoles } from "../command-roles.js";
import type { ShellAssignment } from "../shell-assignments.js";
import type { Redirect, SimpleCommand } from "../shell-parser/shell-ast.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";

/**
 * The lines a command writes to a GitHub Actions environment file (rounds 23 and 24): `echo
 * "C=npx …" >> "$GITHUB_ENV"` sets C for the later steps, and `>> "$GITHUB_OUTPUT"` sets a step
 * output, as `export C="npx …"` would. So a written line is read as that assignment, where it is
 * written, and its value is renamed there (github-env-ops.ts reads what the later steps get).
 * The reader gives the destination (`envFile`): the command's own redirect, the redirect of the
 * group or subshell around it, or a `tee` after it in its pipeline. The writers are `echo` with
 * one word and `printf` with a `%s` format; the multiline form (`NAME<<EOF`, the value lines,
 * `EOF`) spans several writes to one file, so its state is kept per file (`EnvBlocks`).
 */

/** A multiline value being written: its name and the line that ends it. */
interface EnvBlock {
  readonly name: string;
  readonly delimiter: string;
}

/** The open multiline value of each environment file, by the file as written. */
export type EnvBlocks = Map<string, EnvBlock>;

const ECHO = "echo";
const PRINTF = "printf";
const TEE = "tee";
/** The operators that write a command's output to a file. */
const WRITE_OPERATORS: ReadonlySet<string> = new Set([">", ">>", ">|"]);
/** An environment file of GitHub Actions as a redirect target names it. */
const ENVIRONMENT_FILE_RE = /^(["']?)\$(?:GITHUB_(?:ENV|OUTPUT)|\{GITHUB_(?:ENV|OUTPUT)\})\1$/;
/** The `NAME=` a written line starts with, as written: in quotes or not. */
const WRITTEN_NAME_RE = /^["']?([A-Za-z_][A-Za-z0-9_-]*)=/;
/** The first line of a multiline value: `NAME<<DELIMITER`. */
const BLOCK_START_RE = /^([A-Za-z_][A-Za-z0-9_-]*)<<([A-Za-z0-9_-]+)$/;
/** A `printf` format that writes its one argument as a line, or as the value of a name. */
const LINE_FORMATS: ReadonlySet<string> = new Set(["%s", "%s\\n"]);
const NAMED_FORMAT_RE = /^([A-Za-z_][A-Za-z0-9_-]*)=%s(?:\\n)?$/;
const BLOCK_FORMAT_RE = /^([A-Za-z_][A-Za-z0-9_-]*)<<([A-Za-z0-9_-]+)(?:\\n)?$/;
const OPTION = "-";

/** Whether a word names an environment file (`"$GITHUB_ENV"`, `${GITHUB_OUTPUT}`). */
export const isEnvironmentFile = (raw: string): boolean => ENVIRONMENT_FILE_RE.test(raw);

/** The environment file that redirects send the output to, as written; none for another. */
export function redirectedEnvFile(text: string, redirects: readonly Redirect[]) {
  const written = redirects.filter((redirect) => WRITE_OPERATORS.has(redirect.operator));
  const raw = written.at(-1)?.target.span;
  const target = raw === undefined ? "" : text.slice(raw.start, raw.end);
  return isEnvironmentFile(target) ? target : undefined;
}

/** The environment file a `tee` writes its input to (`… | tee -a "$GITHUB_ENV"`); none else. */
export function teeEnvFile(text: string, command: SimpleCommand | undefined) {
  const [program, ...rest] = command?.words ?? [];
  const isTee = program !== undefined && text.slice(program.span.start, program.span.end) === TEE;
  const files = rest.map((word) => text.slice(word.span.start, word.span.end));
  return isTee ? files.find(isEnvironmentFile) : undefined;
}

/** One line a writer writes: the word it comes from and where in that word the line starts. */
interface WrittenLine {
  readonly word: ShellWord;
  readonly name?: string;
}

/** The line that an `echo` of one word or a `printf` of a line format writes; none else. */
function writtenLine(command: ShellCommand): WrittenLine | undefined {
  const program = commandRoles(command).program;
  const [first, ...rest] = command.slice((program ?? command.length) + 1);
  const writer = program === undefined ? undefined : command[program]?.value;
  if (writer === ECHO) {
    return first !== undefined && rest.length === 0 ? { word: first } : undefined;
  }
  const [argument, ...more] = rest;
  if (writer !== PRINTF || first === undefined || first.value.startsWith(OPTION)) {
    return undefined;
  }
  if (argument === undefined) {
    const block = BLOCK_FORMAT_RE.exec(first.value);
    return block === null ? undefined : { word: { ...first, value: `${block[1]}<<${block[2]}` } };
  }
  const named = NAMED_FORMAT_RE.exec(first.value)?.[1];
  const isLine = more.length === 0 && (LINE_FORMATS.has(first.value) || named !== undefined);
  return isLine ? { word: argument, ...(named === undefined ? {} : { name: named }) } : undefined;
}

/** The assignment of the value of `word` after `head` characters of its text as written. */
const assignment = (name: string, word: ShellWord, head: number): ShellAssignment => ({
  name,
  value: head === 0 ? word.value : word.value.slice(word.value.indexOf("=") + 1),
  word,
  isAppend: false,
  head,
});

/**
 * The assignment that a write of `command` to the environment file `file` makes, reading the
 * multiline state of that file in `blocks`; undefined for a write that sets no value it can read.
 */
export function environmentFileAssignment(
  command: ShellCommand,
  file: string,
  blocks: EnvBlocks,
): ShellAssignment | undefined {
  const line = writtenLine(command);
  if (line === undefined) {
    return undefined;
  }
  if (line.name !== undefined) {
    return assignment(line.name, line.word, 0);
  }
  const open = blocks.get(file);
  if (open !== undefined) {
    if (line.word.value === open.delimiter) {
      blocks.delete(file);
      return undefined;
    }
    return assignment(open.name, line.word, 0);
  }
  const block = BLOCK_START_RE.exec(line.word.value);
  if (block !== null) {
    blocks.set(file, { name: block[1] ?? "", delimiter: block[2] ?? "" });
    return undefined;
  }
  const name = WRITTEN_NAME_RE.exec(line.word.raw)?.[1];
  return name === undefined
    ? undefined
    : assignment(name, line.word, line.word.raw.indexOf("=") + 1);
}
