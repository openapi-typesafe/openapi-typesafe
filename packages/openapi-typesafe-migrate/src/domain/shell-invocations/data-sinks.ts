import { commandRoles } from "../command-roles.js";
import type { LexedWord, WordPart } from "../shell-lexer/word-parts.js";
import type { Redirect, SimpleCommand } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { passesInput, programName, readsScriptInput } from "./second-shells.js";

/**
 * Where data may go that the tool does not follow (ADR-048, the safe fallback of the second
 * shell model). A command that reads data is a shell that runs it (the precise sinks of
 * second-shells.ts), passes it on (`cat`, `tee`), filters it (`sed`, `grep`, `rev`), drops it
 * (`pbcopy`, `grep -q`), or is any other program, which may run it (`xargs sh -c`, a function).
 * Data that may run is read as a script and decided by the same policy, as steps only.
 */

/** What a command does with the data it reads. */
export type ConsumerKind = "shell" | "pass" | "filter" | "drop" | "unknown";

/** Programs that write a changed copy of their input. */
const FILTERS: ReadonlySet<string> = new Set([
  "rev",
  "sed",
  "tr",
  "grep",
  "egrep",
  "fgrep",
  "head",
  "tail",
  "sort",
  "uniq",
  "cut",
  "base64",
  "xxd",
  "fold",
  "nl",
  "cat",
  "tee",
]);
/** Programs that keep their input from any shell: the clipboard, counters, loggers. */
const DROPS: ReadonlySet<string> = new Set([
  "pbcopy",
  "xclip",
  "xsel",
  "wl-copy",
  "clip",
  "clip.exe",
  "wc",
  "logger",
  "mail",
  "true",
  ":",
]);
const GREP = "grep";
/** grep's options that print no lines: `-q`, `-c`, `-l`, `-L`, alone or in a group. */
const QUIET_GREP_LONG: ReadonlySet<string> = new Set(["--quiet", "--silent", "--count"]);
const SHORT_OPTIONS_RE = /^-[A-Za-z]+$/;
const QUIET_LETTERS_RE = /[qclL]/;
const isQuietGrepOption = (word: string): boolean =>
  QUIET_GREP_LONG.has(word) || (SHORT_OPTIONS_RE.test(word) && QUIET_LETTERS_RE.test(word));
/** Launchers that turn their input into arguments of the program they run. */
const XARGS = "xargs";
const PATH_SEPARATOR = "/";
const CAT = "cat";
const OPTION_RE = /^-./;
/** The words of `cat` that read its input: options, `-` and `/dev/stdin`. */
const isInputWord = (word: string): boolean =>
  OPTION_RE.test(word) || word === "-" || word === "/dev/stdin";

/** The kind of a command that reads data on its input. */
export function consumerKind(words: ShellCommand, hasHeredoc: boolean): ConsumerKind {
  if (readsScriptInput(words)) {
    return "shell";
  }
  const launchers = words.slice(0, commandRoles(words).program ?? 0);
  if (launchers.some((word) => word.value.split(PATH_SEPARATOR).at(-1) === XARGS)) {
    return "unknown";
  }
  const program = programName(words);
  if (program === undefined || DROPS.has(program.name)) {
    return "drop";
  }
  if (passesInput(words, hasHeredoc)) {
    return "pass";
  }
  const options = words.slice(program.index + 1);
  if (program.name === GREP && options.some((word) => isQuietGrepOption(word.value))) {
    return "drop";
  }
  // `cat file` writes the file, not its input.
  if (program.name === CAT && options.some((word) => !isInputWord(word.value))) {
    return "drop";
  }
  return FILTERS.has(program.name) ? "filter" : "unknown";
}

/** The process substitutions that a word is (`<(…)`), as data the command reads. */
function processParts(parts: readonly WordPart[]): Span[] {
  const [part, ...rest] = parts;
  return part?.kind === "subst" && part.isProcess && rest.length === 0 ? [part.span] : [];
}

/** The substitutions of a here-string, in double quotes too. */
function hereStringParts(parts: readonly WordPart[]): Span[] {
  return parts.flatMap((part): Span[] => {
    if (part.kind === "double-quoted") {
      return hereStringParts(part.parts);
    }
    return part.kind === "subst" || part.kind === "backquote" ? [part.span] : [];
  });
}

const HERE_STRING = "<<<";
const INPUT = "<";

/**
 * The substitutions whose output a command that is no shell reads as data: its process
 * substitutions (`mapfile < <(…)`, `diff <(…)`) and the substitutions of its here-string
 * (`readarray <<< "$(…)"`), when it may run them.
 */
export function dataHoles(command: SimpleCommand, words: ShellCommand): Span[] {
  if (consumerKind(words, false) !== "unknown") {
    return [];
  }
  const fromRedirects = command.redirects.flatMap((redirect) => {
    if (redirect.operator === HERE_STRING) {
      return hereStringParts(redirect.target.parts);
    }
    return redirect.operator === INPUT ? processParts(redirect.target.parts) : [];
  });
  const fromWords = command.words.flatMap((word: LexedWord) => processParts(word.parts));
  return [...fromWords, ...fromRedirects];
}

/** The redirections of a command's output. */
const OUTPUT_OPERATORS: ReadonlySet<string> = new Set([">", ">>", ">|", "&>", "&>>"]);
const DUPLICATE = ">&";
/** The files where output goes to no program: the terminal, nothing, the output itself. */
const PLAIN_FILES: ReadonlySet<string> = new Set([
  "/dev/null",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/tty",
]);
/** The descriptors that are output and error, and `-`, which closes one. */
const PLAIN_DESCRIPTORS: ReadonlySet<string> = new Set(["1", "2", "-"]);

const QUOTES_RE = /["']/g;

/** The text of a redirection's target without quotes. */
const targetText = (source: string, target: LexedWord): string =>
  source.slice(target.span.start, target.span.end).replace(QUOTES_RE, "");

/**
 * Whether the output that redirections send somewhere may run: a file or a variable that the
 * text names again (`> t.sh; sh t.sh`), a descriptor of its own (`>&"${COPROC[1]}"`), a process
 * substitution (`> >(sh)`). The terminal, `/dev/null` and a file never named again do not run.
 */
export function isRunnableOutput(source: string, redirects: readonly Redirect[]): boolean {
  return redirects.some((redirect) => {
    const text = targetText(source, redirect.target);
    if (redirect.operator === DUPLICATE) {
      return !PLAIN_DESCRIPTORS.has(text);
    }
    if (!OUTPUT_OPERATORS.has(redirect.operator)) {
      return false;
    }
    if (processParts(redirect.target.parts).length > 0) {
      return true;
    }
    // A file or variable (`"$F"`) that the text names again may be run there.
    const name = text.split(PATH_SEPARATOR).at(-1) ?? text;
    return !PLAIN_FILES.has(text) && source.split(name).length > 2;
  });
}

/** Whether a command sends its output somewhere (a file, a descriptor, a substitution). */
export const redirectsOutput = (redirects: readonly Redirect[]): boolean =>
  redirects.some(
    (redirect) => redirect.operator === DUPLICATE || OUTPUT_OPERATORS.has(redirect.operator),
  );
