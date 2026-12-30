import { commandRoles } from "../command-roles.js";
import { mayNameGenerator } from "../package-names.js";
import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { findInvocations, type Invocation } from "./invocation-finder.js";
import { WRITERS } from "./producer-texts.js";
import { isTextArgument, takesTextArguments } from "./safe-programs.js";

/**
 * Where a shell text's commands hold text, not command places (round 21): the arguments of a
 * program that runs none of them or writes them (`grep -r openapi-typescript src`, `echo "…"`).
 * Only commands of the text itself count; a command inside a word's script keeps its places, as
 * its output is a value (`$(echo …)`, twenty-fourth review). A command whose output a pipe
 * passes on (`echo "npx …" | sh`) keeps its places too: what it writes may run. So does an
 * assignment written into a file (`echo "C=npx openapi-typescript …" >> build.env`, round 27):
 * a dotenv report, `source` or an `--env-file` loads it as a value that a later step may run.
 */

/** The operators that pass a command's output to the next command. */
const PIPES: ReadonlySet<string> = new Set(["|", "|&"]);
/** Redirection operators, which come with a target word and end no command. */
const REDIRECTION_RE = /^\d*(?:[<>]{1,3}[&|]?|&>>?)$/;
/** The redirections that write a command's output into a file. */
const OUTPUT_REDIRECTION_RE = /^(?:1?>{1,2}\|?|&>>?)$/;
/** Text that is an assignment (`C=…`), as an environment file holds it. */
const ASSIGNMENT_TEXT_RE = /^[A-Za-z_]\w*=/;
/**
 * The targets that only show text and load no value: the job summary of GitHub Actions, the
 * streams, and prose files. Any other file may be loaded as an environment.
 */
const TEXT_TARGET_RE = /GITHUB_STEP_SUMMARY|^\/dev\/(?:stdout|stderr|null)$|\.(?:md|txt|log)"?$/;
/** `printf -v NAME`: printf sets a variable, which a later command may run. */
const PRINTF_TO_VARIABLE = "-v";

/**
 * Whether a redirection after `end`, before the command ends, writes its output into a file that
 * may be loaded as an environment (above).
 */
function isWrittenToFile(operators: readonly PlacedOperator[], end: number): boolean {
  for (let index = firstAtOrAfter(operators, end); index < operators.length; index += 1) {
    const { operator, target } = operators[index] as PlacedOperator;
    if (!REDIRECTION_RE.test(operator)) {
      return false;
    }
    if (OUTPUT_REDIRECTION_RE.test(operator) && !TEXT_TARGET_RE.test(target)) {
      return true;
    }
  }
  return false;
}

/** An operator of a text and where it starts. */
interface PlacedOperator {
  readonly start: number;
  readonly operator: string;
  /** The word after it, as written: a redirection's target file. */
  readonly target: string;
}

/** The index of the first item at or after `end`, by binary search over their starts. */
function firstAtOrAfter(operators: readonly { readonly start: number }[], end: number): number {
  let low = 0;
  let high = operators.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((operators[middle] as Span).start < end) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** The first operator after `end` that is no redirection: what follows the command. */
function operatorAfter(operators: readonly PlacedOperator[], end: number): string | undefined {
  for (let index = firstAtOrAfter(operators, end); index < operators.length; index += 1) {
    const { operator } = operators[index] as PlacedOperator;
    if (!REDIRECTION_RE.test(operator)) {
      return operator;
    }
  }
  return undefined;
}

/** The operators of a text, in order, each with the word after it. */
function operatorsOf(text: string): PlacedOperator[] {
  const tokens = lexShell({ text }).tokens;
  return tokens.flatMap((token, index) => {
    if (token.kind !== "operator") {
      return [];
    }
    const next = tokens[index + 1];
    const target = next?.kind === "word" ? text.slice(next.span.start, next.span.end) : "";
    return [{ start: token.span.start, operator: token.operator, target }];
  });
}

/** Whether the command at `program` only prints its arguments: `echo`, `printf` without `-v`. */
const isPrinter = (words: ShellCommand, program: number): boolean =>
  WRITERS.has(words[program]?.value ?? "") &&
  !words.slice(program + 1).some(({ value }) => value === PRINTF_TO_VARIABLE);

/** Whether a command lies inside a word of another command: a script of that word. */
function isNestedCommand(
  words: ShellCommand,
  invocations: readonly { readonly words: ShellCommand }[],
): boolean {
  const start = words[0]?.start ?? 0;
  return invocations.some(
    (other) =>
      other.words !== words && other.words.some((word) => word.start < start && start < word.end),
  );
}

/** Whether a word holds a command that runs the generator: only the output of that is printed. */
function runsInWords(invocations: readonly Invocation[], text: string): (word: Span) => boolean {
  const runs = invocations
    .filter(({ script }) => script.text !== text)
    .flatMap(({ words }) => words.filter(({ value }) => mayNameGenerator(value)))
    .sort((one, other) => one.start - other.start);
  return ({ start, end }) => (runs[firstAtOrAfter(runs, start)]?.start ?? end) < end;
}

/**
 * Which arguments count: `text`, the text arguments (above); `printed`, only what `echo` and
 * `printf` print to a stream or a prose file, which no program reads (round 28).
 */
export type ArgumentReading = "text" | "printed";

/**
 * The spans of the text arguments of a shell text's own commands (above). Read as `printed`, a
 * variable used there is read by no program: a value only it reads may be renamed.
 */
export function textArgumentSpans(text: string, reading: ArgumentReading = "text"): Span[] {
  let operators: PlacedOperator[] | undefined;
  const placed = () => {
    operators ??= operatorsOf(text);
    return operators;
  };
  const isPassedOn = (words: readonly ShellWord[]) => {
    const end = (words.at(-1) as ShellWord).end;
    const isWritten = reading === "printed" && isWrittenToFile(placed(), end);
    return isWritten || PIPES.has(operatorAfter(placed(), end) ?? "");
  };
  const isWrittenValue = ({ value, end }: ShellWord) =>
    ASSIGNMENT_TEXT_RE.test(value) && isWrittenToFile(placed(), end);
  const { invocations } = findInvocations(text);
  const isTextProgram = reading === "printed" ? isPrinter : takesTextArguments;
  // A printed command inside a word (`x=$(echo $G)`) gives its output to that word, a value.
  const isInWord = (words: ShellCommand) =>
    reading === "printed" && isNestedCommand(words, invocations);
  const holdsRun = runsInWords(invocations, text);
  return invocations.flatMap(({ script, words }) => {
    const program = commandRoles(words).program;
    if (script.text !== text || program === undefined || !isTextProgram(words, program)) {
      return [];
    }
    return isPassedOn(words) || isInWord(words)
      ? []
      : words
          .slice(program + 1)
          .filter((word) => isTextArgument(word.value) && !isWrittenValue(word) && !holdsRun(word))
          .map(({ start, end }) => ({ start, end }));
  });
}
