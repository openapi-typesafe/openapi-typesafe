import { commandRoles } from "../command-roles.js";
import type { Redirect } from "../shell-parser/shell-ast.js";
import { SHELLS } from "../shell-scripts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { ConsumerKind } from "./data-sinks.js";
import { processParts } from "./data-sinks.js";

/**
 * Where the output of a command goes, read from the AST (ADR-048, the second-shell fallback):
 * a program that may run it, a known shell (the precise layer), nowhere that runs (a program
 * that drops it, the terminal, `/dev/null`), the output of the script, or a place named by a
 * key that a later command may run: a file (`> gen.sh`, then `sh gen.sh`), the output of a
 * function (`gen() { echo …; }`, then `gen | sh`), a variable (`a=(…)`, then `eval "${a[*]}"`).
 */
export type Destination =
  | { readonly kind: "run" }
  | { readonly kind: "shell" }
  | { readonly kind: "none" }
  | { readonly kind: "output" }
  | { readonly kind: "key"; readonly key: string };

export const RUN: Destination = { kind: "run" };
export const NONE: Destination = { kind: "none" };
export const OUTPUT: Destination = { kind: "output" };

/** The key of a file, by its name as written, without quotes and a leading `./`. */
export const fileKey = (name: string): string =>
  `file:${name.replace(QUOTES_RE, "").replace(HERE_RE, "")}`;
/** The key of the output of a function. */
export const functionKey = (name: string): string => `function:${name}`;
/** The key of a variable's value. */
export const variableKey = (name: string): string => `variable:${name}`;

const QUOTES_RE = /["']/g;
const HERE_RE = /^(?:\.\/)+/;
const OUTPUT_OPERATORS: ReadonlySet<string> = new Set([">", ">>", ">|", "&>", "&>>"]);
const DUPLICATE = ">&";
const STDOUT = "1";
/** The files where output reaches no program, and the output itself. */
const DROPPED_FILES: ReadonlySet<string> = new Set(["/dev/null", "/dev/stderr", "/dev/tty"]);
const SAME_FILES: ReadonlySet<string> = new Set(["/dev/stdout", "/dev/fd/1"]);
/** `>&2` sends output to the error, `>&-` closes it. */
const DROPPED_DESCRIPTORS: ReadonlySet<string> = new Set(["2", "-"]);
const BLANK_RE = /[ \t]/;
const DIGIT_RE = /\d/;

/**
 * The descriptor a redirection is for: the digits before its operator (`2>`), else the output.
 * The parser keeps the operator without them, so they are read from the text before it.
 */
function descriptorOf(source: string, redirect: Redirect): string {
  let at = redirect.target.span.start;
  while (at > 0 && BLANK_RE.test(source[at - 1] ?? "")) {
    at -= 1;
  }
  const end = at - redirect.operator.length;
  let start = end;
  while (start > 0 && DIGIT_RE.test(source[start - 1] ?? "")) {
    start -= 1;
  }
  return start === end ? STDOUT : source.slice(start, end);
}

/** Where one redirection of the output sends it; undefined for one that keeps it where it is. */
function redirectDestination(source: string, redirect: Redirect): Destination | undefined {
  const text = source.slice(redirect.target.span.start, redirect.target.span.end);
  const name = text.replace(QUOTES_RE, "");
  if (redirect.operator === DUPLICATE) {
    // A descriptor of its own (`>&3`, `>&"${COPROC[1]}"`) may lead to a shell.
    return name === STDOUT ? undefined : DROPPED_DESCRIPTORS.has(name) ? NONE : RUN;
  }
  if (processParts(redirect.target.parts).length > 0) {
    return RUN;
  }
  if (SAME_FILES.has(name)) {
    return undefined;
  }
  return DROPPED_FILES.has(name) ? NONE : { kind: "key", key: fileKey(text) };
}

/** Where the redirections of a command send its output; undefined when none does. */
export function outputDestination(
  source: string,
  redirects: readonly Redirect[],
): Destination | undefined {
  let destination: Destination | undefined;
  for (const redirect of redirects) {
    const isOutput = OUTPUT_OPERATORS.has(redirect.operator) || redirect.operator === DUPLICATE;
    // `&>` has no descriptor before it, so it reads as the output's, which it sends too.
    if (isOutput && descriptorOf(source, redirect) === STDOUT) {
      destination = redirectDestination(source, redirect) ?? destination;
    }
  }
  return destination;
}

/** Where the output of a command goes that a consumer of the kind `kind` reads. */
export function through(kind: ConsumerKind, after: Destination): Destination {
  switch (kind) {
    case "unknown":
      return RUN;
    case "shell":
      return { kind: "shell" };
    case "drop":
      return NONE;
    case "pass":
      return after;
    case "filter":
      // Past a filter, the text a shell reads is no longer the text written: data.
      return after.kind === "shell" ? RUN : after;
  }
}

const SOURCES: ReadonlySet<string> = new Set(["source", "."]);
const INPUT_FILES: ReadonlySet<string> = new Set(["/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);
const OPTION_RE = /^[-+]/;
const COMMAND_OPTION_RE = /^-[A-Za-z]*c/;
/** Options of a shell that take the next word as their argument: `-o pipefail`, `+O extglob`. */
const ARGUMENT_OPTIONS: ReadonlySet<string> = new Set(["-o", "+o", "-O", "+O"]);
const END_OF_OPTIONS = "--";
const INPUT = "<";
const PATH_SEPARATOR = "/";

/** The index of the first word that is no option nor an option's argument; past the end if none. */
function firstOperand(after: ShellCommand): number {
  for (let index = 0; index < after.length; index++) {
    const value = after[index]?.value ?? "";
    if (value === END_OF_OPTIONS) {
      return index + 1;
    }
    if (!OPTION_RE.test(value)) {
      return index;
    }
    index += ARGUMENT_OPTIONS.has(value) ? 1 : 0;
  }
  return after.length;
}

/** Whether the program of a command is a shell or `source`. */
function isScriptRunner(words: ShellCommand, program: number): boolean {
  const name = words[program]?.value.split(PATH_SEPARATOR).at(-1) ?? "";
  return SOURCES.has(name) || SHELLS.has(name);
}

/** The file that a shell reads its script from as input: `bash < gen.sh`. */
function inputFile(source: string, redirects: readonly Redirect[]): string | undefined {
  const input = redirects.findLast((redirect) => redirect.operator === INPUT);
  return input && source.slice(input.target.span.start, input.target.span.end);
}

/**
 * The script file that a shell or `source` runs: its first word past the options and their
 * arguments, else its input (`bash < F`, `sh /dev/stdin < F`); none for `-c`, whose operand is
 * a command line.
 */
function scriptFile(words: ShellCommand, program: number, input: () => string | undefined) {
  const after = words.slice(program + 1);
  const operand = firstOperand(after);
  const options = after.slice(0, operand);
  if (options.some((word) => COMMAND_OPTION_RE.test(word.value))) {
    return undefined;
  }
  const value = after[operand]?.value;
  return value === undefined || INPUT_FILES.has(value) ? input() : value;
}

/**
 * The keys of the files a command runs as a script: `sh F`, `bash -o pipefail F`, `. F`,
 * `source F`, `bash < F`, and a program named by a path (`./gen.sh`, `run/gen.sh`).
 */
export function runFileKeys(
  words: ShellCommand,
  redirects: readonly Redirect[],
  source: string,
): string[] {
  const program = commandRoles(words).program;
  const name = program === undefined ? undefined : words[program]?.value;
  if (program === undefined || name === undefined) {
    return [];
  }
  if (isScriptRunner(words, program)) {
    const file = scriptFile(words, program, () => inputFile(source, redirects));
    return file === undefined ? [] : [fileKey(file)];
  }
  return name.includes(PATH_SEPARATOR) ? [fileKey(name)] : [];
}

/** A copy or move of one file to another: `cp F G`, `mv F G`; none with options or folders. */
export function fileCopy(words: ShellCommand): { from: string; to: string } | undefined {
  const program = commandRoles(words).program;
  const operands = program === undefined ? [] : words.slice(program + 1);
  const [from, to] = operands.map((word) => word.value);
  const isPlain = operands.length === 2 && operands.every((word) => !OPTION_RE.test(word.value));
  return isPlain && from !== undefined && to !== undefined ? { from, to } : undefined;
}
