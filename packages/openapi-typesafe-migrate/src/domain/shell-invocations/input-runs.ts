import { commandRoles } from "../command-roles.js";
import type { Redirect } from "../shell-parser/shell-ast.js";
import { SHELLS } from "../shell-scripts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { inputKey, runFileKeys, runKey } from "./data-destinations.js";

/**
 * Files whose lines run as code without a shell given the file (round 23): `xargs -a F -I{} sh
 * -c {}` runs each line of F as a command line, and a loop that reads its input from F and
 * evaluates what it reads (`while read -r l; do eval "$l"; done < F`) runs F line by line. Both
 * run the file whole, so it is read as a shell script, as `sh F` is (data-destinations.ts).
 */

/** Where a command is: the text it is in and its redirections. */
interface CommandInput {
  readonly source: string;
  readonly redirects: readonly Redirect[];
}

const XARGS = "xargs";
const PATH_SEPARATOR = "/";
/** The options of `xargs` that name the file it reads its input from. */
const ARG_FILE_OPTIONS: ReadonlySet<string> = new Set(["-a", "--arg-file"]);
const ARG_FILE_RE = /^(?:-a|--arg-file=)(.+)$/;
/** The `-c` option of a shell, alone or in a cluster. */
const COMMAND_OPTION_RE = /^-[A-Zabd-z]*c[A-Za-z]*$/;
/** The replace string of `xargs -I{}` and `-i`, which a command line names to get each line. */
const REPLACE_MARK = "{}";

const baseName = (path: string): string => path.split(PATH_SEPARATOR).at(-1) ?? "";

/** The key of the file `xargs` reads its input from: `-a F`, `--arg-file=F`, or `< F`. */
function xargsInputKey(launchers: ShellCommand, input: CommandInput): string | undefined {
  const start = launchers.findIndex((word) => baseName(word.value) === XARGS);
  for (let index = start + 1; start >= 0 && index < launchers.length; index += 1) {
    const word = launchers[index];
    const next = launchers[index + 1];
    if (word !== undefined && ARG_FILE_OPTIONS.has(word.value) && next !== undefined) {
      return runKey(next.raw, next.value);
    }
    const glued = word === undefined ? undefined : ARG_FILE_RE.exec(word.value)?.[1];
    if (word !== undefined && glued !== undefined) {
      return runKey(word.raw, glued);
    }
  }
  return inputKey(input.source, input.redirects);
}

/**
 * The keys of the files a simple command runs as a script (data-destinations.ts
 * `runFileKeys`), and of the file whose lines a shell that `xargs` starts runs (below).
 */
export const commandRunKeys = (
  words: ShellCommand,
  source: string,
  redirects: readonly Redirect[],
): string[] => [
  ...runFileKeys(words, redirects, source),
  ...xargsCodeKeys(words, { source, redirects }),
  ...arrayCodeKeys(words, { source, redirects }),
];

/** The builtins that read the lines of their input into an array. */
const ARRAY_READERS: ReadonlySet<string> = new Set(["mapfile", "readarray"]);
/** Their options that take the next word as their value. */
const ARRAY_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "-d",
  "-n",
  "-O",
  "-s",
  "-u",
  "-C",
  "-c",
]);
/** The array they fill when the command names none. */
const DEFAULT_ARRAY = "MAPFILE";
const OPTION_PREFIX = "-";
const NAME_RE = /^[A-Za-z_]\w*$/;
const EVAL = "eval";
const NAME_CHARACTER_RE = /\w/;
const BLANK_RE = /\s/;
const BRACE = "{";
const DOLLAR = "$";
const QUOTES: ReadonlySet<string> = new Set(['"', "'"]);

/** Whether `eval`, blanks, a quote and `$` or `${` come just before the place `at`. */
function isEvaluatedAt(source: string, at: number): boolean {
  let before = at - 1;
  before -= source[before] === BRACE ? 1 : 0;
  if (source[before] !== DOLLAR) {
    return false;
  }
  before -= 1;
  before -= QUOTES.has(source[before] ?? "") ? 1 : 0;
  const blanksEnd = before;
  while (before >= 0 && BLANK_RE.test(source[before] ?? "")) {
    before -= 1;
  }
  const start = before + 1 - EVAL.length;
  return before < blanksEnd && start >= 0 && source.startsWith(EVAL, start);
}

/** Whether a script evaluates an array by its name: `eval "${L[0]}"`, `eval $L`. */
function evaluatesArray(source: string, name: string): boolean {
  for (let at = source.indexOf(name); at !== -1; at = source.indexOf(name, at + 1)) {
    const isWhole = !NAME_CHARACTER_RE.test(source[at + name.length] ?? "");
    if (isWhole && isEvaluatedAt(source, at)) {
      return true;
    }
  }
  return false;
}

/** The array a `mapfile` fills: its last word that is no option nor an option's value. */
function arrayName(after: ShellCommand): string {
  let name = DEFAULT_ARRAY;
  for (let index = 0; index < after.length; index += 1) {
    const value = after[index]?.value ?? "";
    if (value.startsWith(OPTION_PREFIX)) {
      index += ARRAY_VALUE_OPTIONS.has(value) ? 1 : 0;
    } else {
      name = value;
    }
  }
  return name;
}

/**
 * The file whose lines a script reads into an array and then evaluates (round 24): `mapfile -t
 * L < F` with `eval "${L[0]}"` (or `"${L[@]}"`, `$L`) anywhere in the script runs lines of F as
 * code, so F is read as a shell script, as a loop that evaluates the lines it reads is.
 */
function arrayCodeKeys(words: ShellCommand, input: CommandInput): string[] {
  const program = commandRoles(words).program;
  if (program === undefined || !ARRAY_READERS.has(baseName(words[program]?.value ?? ""))) {
    return [];
  }
  const name = arrayName(words.slice(program + 1));
  if (!NAME_RE.test(name)) {
    return [];
  }
  const isRun = evaluatesArray(input.source, name);
  const key = isRun ? inputKey(input.source, input.redirects) : undefined;
  return key === undefined ? [] : [key];
}

/**
 * The file whose lines a shell that `xargs` starts runs as its command line (`xargs -a F -I{}
 * sh -c {}`); none where the line is no command line of the shell, or no `xargs` starts it.
 */
function xargsCodeKeys(words: ShellCommand, input: CommandInput): string[] {
  const program = commandRoles(words).program ?? words.length;
  const launchers = words.slice(0, program);
  const after = words.slice(program + 1);
  const option = after.findIndex((word) => COMMAND_OPTION_RE.test(word.value));
  const line = option < 0 ? undefined : after[option + 1];
  const isShell = SHELLS.has(baseName(words[program]?.value ?? ""));
  const isFed = launchers.some((word) => baseName(word.value) === XARGS);
  if (!isShell || !isFed || line?.raw.includes(REPLACE_MARK) !== true) {
    return [];
  }
  const key = xargsInputKey(launchers, input);
  return key === undefined ? [] : [key];
}

/** Commands of a body that run text as code: `eval`, `sh -c`, `source`. */
const EVALUATING_RE = /(?:^|[\s;&|({])(?:eval|source|(?:ba|da|z|k)?sh\s+-[A-Za-z]*c)(?=\s)/;
const PROCESS_SUBSTITUTION = "<(";

/**
 * The file that a compound command (a loop, a group) reads as its input and whose lines its
 * body evaluates (`while read -r l; do eval "$l"; done < F`); none for a body that evaluates
 * nothing, which reads the lines as data.
 */
export function evaluatedInputKeys(
  command: { readonly span: Span; readonly redirects: readonly Redirect[] },
  source: string,
): string[] {
  const { redirects } = command;
  // The body is searched only for a compound that reads a file, so nested compounds cost no
  // more than their text (work-growth.test.ts).
  const key = redirects.length === 0 ? undefined : inputKey(source, redirects);
  const isProcess = redirects.at(-1)?.target.parts[0]?.kind === "subst";
  if (key === undefined || isProcess || key.includes(PROCESS_SUBSTITUTION)) {
    return [];
  }
  const body = source.slice(command.span.start, command.span.end);
  return EVALUATING_RE.test(body) ? [key] : [];
}
