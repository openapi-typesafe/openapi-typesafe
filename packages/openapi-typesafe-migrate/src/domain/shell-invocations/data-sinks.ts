import { commandRoles } from "../command-roles.js";
import type { LexedWord, WordPart } from "../shell-lexer/word-parts.js";
import type { Redirect } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { passesInput, programName, readsScriptInput } from "./second-shells.js";

/**
 * Where data may go that the tool does not follow (ADR-048, the safe fallback of the second
 * shell model). A command that reads data is a shell that runs it (the precise sinks of
 * second-shells.ts), passes it on (`cat`, `tee`), filters it (`sed`, `grep`, `rev`), drops it
 * (`pbcopy`, `grep -q`, `curl -d @-`), or is any other program, which may run it (`xargs sh -c`,
 * a function). Data that may run is read as a script and decided by the same policy, as steps
 * only.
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
/**
 * Programs that keep their input from any shell: the clipboard, counters, loggers, and the
 * programs that send it over the network (`curl -d @-`, `gh issue comment --body-file -`, mail).
 */
export const DROPS: ReadonlySet<string> = new Set([
  "pbcopy",
  "xclip",
  "xsel",
  "wl-copy",
  "clip",
  "clip.exe",
  "wc",
  "logger",
  "mail",
  "mailx",
  "sendmail",
  "curl",
  "gh",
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

/** The files that `cat` writes, past its options: those that are not its input. */
export function catFiles(words: ShellCommand): string[] {
  const program = programName(words);
  if (program?.name !== CAT) {
    return [];
  }
  const options = words.slice(program.index + 1).map((word) => word.value);
  return options.filter((word) => !isInputWord(word));
}

/** The process substitutions that a word is (`<(…)`), as data the command reads. */
export function processParts(parts: readonly WordPart[]): Span[] {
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
 * The substitutions whose output a command reads on its input by its redirections: a process
 * substitution (`done < <(…)`) and those of a here-string (`readarray <<< "$(…)"`).
 */
export const inputHoles = (redirects: readonly Redirect[]): Span[] =>
  redirects.flatMap((redirect) => {
    if (redirect.operator === HERE_STRING) {
      return hereStringParts(redirect.target.parts);
    }
    return redirect.operator === INPUT ? processParts(redirect.target.parts) : [];
  });

/**
 * The substitutions whose output a command that is no shell reads as data: its process
 * substitutions (`mapfile < <(…)`, `diff <(…)`) and the substitutions of its here-string
 * (`readarray <<< "$(…)"`), when it may run them.
 */
export function dataHoles(
  command: { readonly words: readonly LexedWord[]; readonly redirects: readonly Redirect[] },
  words: ShellCommand,
): Span[] {
  if (consumerKind(words, false) !== "unknown") {
    return [];
  }
  const fromWords = command.words.flatMap((word) => processParts(word.parts));
  return [...fromWords, ...inputHoles(command.redirects)];
}
