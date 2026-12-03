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

/** The name of the program of a command after its launchers (`sh` of `sudo /bin/sh`). */
function programName(words: ShellCommand): { name: string; index: number } | undefined {
  const index = commandRoles(words).program;
  const name = index === undefined ? undefined : words[index]?.value.split(PATH_SEPARATOR).at(-1);
  return index === undefined || name === undefined ? undefined : { name, index };
}

/**
 * Whether a command is a shell that runs its input as a script: options only (`sh -x`), or `-s`
 * with arguments after it (`bash -s a b`). `-c` and a script file run something else.
 */
export function readsScriptInput(words: ShellCommand): boolean {
  const program = programName(words);
  if (program === undefined || !SHELLS.has(program.name)) {
    return false;
  }
  let index = program.index + 1;
  for (let word = words[index]?.value; word !== undefined; word = words[index]?.value) {
    if (!OPTION_RE.test(word) || COMMAND_OPTION_RE.test(word)) {
      return false;
    }
    if (INPUT_OPTION_RE.test(word)) {
      return true;
    }
    index += SET_OPTIONS.has(word) ? 2 : 1;
  }
  return true;
}

/**
 * Whether a command of a pipe writes what it reads: `cat` with options only and no
 * here-document, and `tee`, whatever files it writes too.
 */
export function passesInput(words: ShellCommand, hasHeredoc: boolean): boolean {
  const program = programName(words);
  if (program?.name === TEE) {
    return true;
  }
  const options = words.slice((program?.index ?? 0) + 1);
  return (
    program?.name === CAT && !hasHeredoc && options.every((word) => OPTION_RE.test(word.value))
  );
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
 * The substitutions whose output a shell that runs its input reads as its script: those in a
 * here-string (`sh <<< "$(…)"`) and a process substitution it reads (`sh < <(…)`). The rest of
 * a here-string is the second shell's own text, which is not read.
 */
export function inputScriptHoles(command: SimpleCommand): Span[] {
  return command.redirects.flatMap((redirect) => {
    if (redirect.operator === HERE_STRING) {
      return substitutionSpans(redirect.target.parts);
    }
    const [part, ...rest] = redirect.target.parts;
    const isProcess = part?.kind === "subst" && part.isProcess && rest.length === 0;
    return redirect.operator === INPUT && isProcess ? [part.span] : [];
  });
}
