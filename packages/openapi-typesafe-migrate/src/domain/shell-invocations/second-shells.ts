import { commandRoles } from "../command-roles.js";
import { HERE_STRING, INPUT_REDIRECT } from "../shell-lexer/shell-syntax.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { Redirect, SimpleCommand } from "../shell-parser/shell-ast.js";
import { SHELLS } from "../shell-scripts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import type { NestedScript } from "./nested-scripts.js";
import { expandedParts, type ScriptText } from "./script-text.js";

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
const CAT = "cat";
const TEE = "tee";
/** The word that names a program's input among its files. */
const STDIN_WORD = "-";
/** `source` and `.` run a file in the shell itself: `/dev/stdin` is its input. */
const SOURCES: ReadonlySet<string> = new Set(["source", "."]);
/** `sudo -s` and `sudo -i` with no command run a shell, which reads its input as a script. */
const SUDO = "sudo";
const SUDO_SHELL_RE = /^-[A-Za-z]*[is]$|^--(?:shell|login)$/;
/** The options of `cat` and `tee` that write the input byte for byte (`cat -n` does not). */
const CAT_KEEPS_RE = /^-u+$|^--$/;
const TEE_KEEPS_RE = /^-[ai]+$|^--(?:append|ignore-interrupts)?$/;
/** The files that are a program's input. */
const INPUT_FILES: ReadonlySet<string> = new Set(["/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);

/** The process substitution that a word is as a whole (`<(…)`), or nothing. */
export function processParts(parts: readonly WordPart[]): Span[] {
  const [part, ...rest] = parts;
  return part?.kind === "subst" && part.isProcess && rest.length === 0 ? [part.span] : [];
}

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
  if (isLaunchedByXargs(words)) {
    return false;
  }
  if (program === undefined) {
    return isSudoShell(words);
  }
  if (SOURCES.has(program.name)) {
    return INPUT_FILES.has(words[program.index + 1]?.value ?? "");
  }
  if (!SHELLS.has(program.name)) {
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

/** `xargs` gives its input to the program as arguments: the program reads no script from it. */
const XARGS = "xargs";

/** Whether a launcher before the program is `xargs` (`xargs -0 sh`). */
export function isLaunchedByXargs(words: ShellCommand): boolean {
  const launchers = words.slice(0, commandRoles(words).program ?? 0);
  return launchers.some((word) => word.value.split(PATH_SEPARATOR).at(-1) === XARGS);
}

/** Whether a command is `sudo -s` or `sudo -i` with no command: a shell that reads its input. */
function isSudoShell(words: ShellCommand): boolean {
  const sudo = words.findIndex((word) => word.value.split(PATH_SEPARATOR).at(-1) === SUDO);
  return sudo >= 0 && words.slice(sudo + 1).some((word) => SUDO_SHELL_RE.test(word.value));
}

/**
 * Whether a command writes what it reads unchanged: `cat` with no files, or with `-` or
 * `/dev/stdin` among them, and `tee`, whatever files it writes too; each only with options that
 * keep the bytes (`cat -u`, `tee -a`). With a here-document (`hasHeredoc`) the command reads
 * that and not the pipe; `passesInput(words, false)` says it writes the here-document as it is.
 * Another command that writes its input is a filter (data-sinks.ts): what it writes is a step.
 */
export function passesInput(words: ShellCommand, hasHeredoc: boolean): boolean {
  const program = programName(words);
  const options = words.slice((program?.index ?? 0) + 1).map((word) => word.value);
  const flags = options.filter((word) => OPTION_RE.test(word) && word !== STDIN_WORD);
  if (program?.name === TEE) {
    return !hasHeredoc && flags.every((flag) => TEE_KEEPS_RE.test(flag));
  }
  // `cat gen.sh -` writes its input too, after the file.
  const isReadingInput =
    options.every((word) => OPTION_RE.test(word)) ||
    options.some((word) => word === STDIN_WORD || INPUT_FILES.has(word));
  const keepsBytes = flags.every((flag) => CAT_KEEPS_RE.test(flag));
  return program?.name === CAT && !hasHeredoc && isReadingInput && keepsBytes;
}

/**
 * The substitutions whose output a shell runs as its script: a process substitution it reads
 * (`sh < <(…)`), and one that `source`, `.` or a shell runs as a file (`. <(…)`). A
 * here-string it reads is its script as a whole (`hereStringScripts`), whose substitutions are
 * holes there.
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
  return file >= 0 ? processParts(command.words[program.index + 1 + file]?.parts ?? []) : [];
}

/** The process substitutions read as input. */
function redirectHoles(command: SimpleCommand): Span[] {
  return command.redirects.flatMap((redirect) =>
    redirect.operator === INPUT_REDIRECT ? processParts(redirect.target.parts) : [],
  );
}

/**
 * The here-strings that a shell runs as its script (`sh <<< "npx …"`, `bash -s <<< …`): read as
 * the `-c` word of a shell is, after the expansions in them, which the outer shell runs first.
 */
export function hereStringScripts(
  script: ScriptText,
  command: SimpleCommand,
  words: ShellCommand,
): NestedScript[] {
  return readsScriptInput(words) ? hereStringsAsScripts(script, command.redirects) : [];
}

/** Here-strings that a shell runs, by itself or after `cat <<< …` in a pipe, as scripts. */
export const hereStringsAsScripts = (
  script: ScriptText,
  redirects: readonly Redirect[],
): NestedScript[] =>
  hereStringsOf(redirects).map(({ target }) => {
    const expanded = expandedParts(script.text, target.parts, target.span.start);
    return { kind: "derived", expanded, isNamedInPlace: false, sink: { kind: "run" } } as const;
  });

/** The here-strings among redirections (`<<< …`). */
export const hereStringsOf = (redirects: readonly Redirect[]): Redirect[] =>
  redirects.filter((redirect) => redirect.operator === HERE_STRING);
