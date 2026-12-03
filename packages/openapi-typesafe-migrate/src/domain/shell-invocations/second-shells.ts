import { commandRoles } from "../command-roles.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { SimpleCommand } from "../shell-parser/shell-ast.js";
import { SHELLS } from "../shell-scripts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";

/**
 * Where text reaches a second shell that parses it again (ADR-048), apart from the scripts that
 * a word holds (eval, `sh -c`, an assignment): a shell that reads its script from its input, by
 * a pipe (`… | sudo sh -x`) or by a redirection (`sh <<< "$(…)"`, `sh < <(…)`). The programs
 * are found after their launchers by the role tables, as every program is.
 */

const PATH_SEPARATOR = "/";
const OPTION_RE = /^[-+]/;
/** A short option that holds `s`: the shell reads its input, and the words after are arguments. */
const INPUT_OPTION_RE = /^-[A-Za-z]*s/;
/** A short option that holds `c`: the shell runs a word, not its input. */
const COMMAND_OPTION_RE = /^-[A-Za-z]*c/;
/** `-o pipefail` and `+o posix` name a shell option in the next word. */
const SET_OPTIONS: ReadonlySet<string> = new Set(["-o", "+o"]);
const HERE_STRING = "<<<";
const INPUT = "<";
const CAT = "cat";
const TEE = "tee";
/** The word that names a program's input among its files. */
const STDIN_WORD = "-";
/** `source` and `.` run a file in the shell itself: `/dev/stdin` is its input. */
const SOURCES: ReadonlySet<string> = new Set(["source", "."]);
/** The files that are a program's input. */
const INPUT_FILES: ReadonlySet<string> = new Set(["/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);

/** The name of the program of a command after its launchers (`sh` of `sudo /bin/sh`). */
export function programName(words: ShellCommand): { name: string; index: number } | undefined {
  const index = commandRoles(words).program;
  const name = index === undefined ? undefined : words[index]?.value.split(PATH_SEPARATOR).at(-1);
  return index === undefined || name === undefined ? undefined : { name, index };
}

/**
 * Whether a command is a shell that runs its input as a script: options only (`sh -x`), `-s`
 * with arguments after it (`bash -s a b`), or `/dev/stdin` as its script file, which
 * `source` and `.` read too. `-c` and another script file run something else.
 */
export function readsScriptInput(words: ShellCommand): boolean {
  const program = programName(words);
  if (program !== undefined && SOURCES.has(program.name)) {
    return INPUT_FILES.has(words[program.index + 1]?.value ?? "");
  }
  if (program === undefined || !SHELLS.has(program.name)) {
    return false;
  }
  let index = program.index + 1;
  for (let word = words[index]?.value; word !== undefined; word = words[index]?.value) {
    if (!OPTION_RE.test(word) || COMMAND_OPTION_RE.test(word)) {
      return INPUT_FILES.has(word);
    }
    if (INPUT_OPTION_RE.test(word)) {
      return true;
    }
    index += SET_OPTIONS.has(word) ? 2 : 1;
  }
  return true;
}

/**
 * Whether a command of a pipe writes what it reads: `cat` with options only, or with `-` or
 * `/dev/stdin` among its files, and no here-document; and `tee`, whatever files it writes too.
 */
export function passesInput(words: ShellCommand, hasHeredoc: boolean): boolean {
  const program = programName(words);
  if (program?.name === TEE) {
    return true;
  }
  const options = words.slice((program?.index ?? 0) + 1);
  // `cat gen.sh -` writes its input too, after the file.
  const isReadingInput =
    options.every((word) => OPTION_RE.test(word.value)) ||
    options.some((word) => word.value === STDIN_WORD || INPUT_FILES.has(word.value));
  return program?.name === CAT && !hasHeredoc && isReadingInput;
}

/** The spans of the substitutions in some parts, in double quotes too. */
function substitutionSpans(parts: readonly WordPart[]): Span[] {
  return parts.flatMap((part): Span[] => {
    if (part.kind === "double-quoted") {
      return substitutionSpans(part.parts);
    }
    return part.kind === "backquote" || (part.kind === "subst" && !part.isProcess)
      ? [part.span]
      : [];
  });
}

/**
 * The substitutions whose output a shell runs as its script: those in a here-string
 * (`sh <<< "$(…)"`), a process substitution it reads (`sh < <(…)`), and one that `source`,
 * `.` or a shell runs as a file (`. <(…)`). The rest of a here-string is the second shell's
 * own text, which is not read.
 */
export function inputScriptHoles(command: SimpleCommand, words: ShellCommand): Span[] {
  const input = readsScriptInput(words) ? redirectHoles(command) : [];
  return [...scriptFileHoles(command, words), ...input];
}

/** The process substitution that `source <(…)`, `. <(…)` or `bash <(…)` runs as a file. */
function scriptFileHoles(command: SimpleCommand, words: ShellCommand): Span[] {
  const program = programName(words);
  if (program === undefined || !(SOURCES.has(program.name) || SHELLS.has(program.name))) {
    return [];
  }
  // After `-c` the first word is a command line, whose substitutions are run holes already.
  const file = words.slice(program.index + 1).findIndex((word) => !OPTION_RE.test(word.value));
  const [part, ...rest] = command.words[program.index + 1 + file]?.parts ?? [];
  return file >= 0 && part?.kind === "subst" && part.isProcess && rest.length === 0
    ? [part.span]
    : [];
}

/** The substitutions of a here-string and of a process substitution read as input. */
function redirectHoles(command: SimpleCommand): Span[] {
  return command.redirects.flatMap((redirect) => {
    if (redirect.operator === HERE_STRING) {
      return substitutionSpans(redirect.target.parts);
    }
    const [part, ...rest] = redirect.target.parts;
    const isProcess = part?.kind === "subst" && part.isProcess && rest.length === 0;
    return redirect.operator === INPUT && isProcess ? [part.span] : [];
  });
}
