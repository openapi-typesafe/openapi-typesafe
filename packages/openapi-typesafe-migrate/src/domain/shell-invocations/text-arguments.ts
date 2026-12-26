import { commandRoles } from "../command-roles.js";
import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { findInvocations } from "./invocation-finder.js";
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

/** The index of the first operator at or after `end`, by binary search over their starts. */
function firstAtOrAfter(operators: readonly PlacedOperator[], end: number): number {
  let low = 0;
  let high = operators.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((operators[middle] as PlacedOperator).start < end) {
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

/** The spans of the text arguments of a shell text's own commands (above). */
export function textArgumentSpans(text: string): Span[] {
  let operators: PlacedOperator[] | undefined;
  const placed = () => {
    operators ??= operatorsOf(text);
    return operators;
  };
  const isPiped = (words: readonly ShellWord[]) =>
    PIPES.has(operatorAfter(placed(), (words.at(-1) as ShellWord).end) ?? "");
  const isWrittenValue = ({ value, end }: ShellWord) =>
    ASSIGNMENT_TEXT_RE.test(value) && isWrittenToFile(placed(), end);
  return findInvocations(text).invocations.flatMap(({ script, words }) => {
    const program = commandRoles(words).program;
    if (script.text !== text || program === undefined || !takesTextArguments(words, program)) {
      return [];
    }
    return isPiped(words)
      ? []
      : words
          .slice(program + 1)
          .filter((word) => isTextArgument(word.value) && !isWrittenValue(word))
          .map(({ start, end }) => ({ start, end }));
  });
}
