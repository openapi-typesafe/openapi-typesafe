import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { Command, Redirect } from "../shell-parser/shell-ast.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import type { Span } from "../source/span.js";

/**
 * The here-documents a shell text only prints (ADR-048, "Fail closed"): the bodies a lone `cat`
 * reads, at the top of the text, whose output goes to the terminal or to a file nothing runs
 * (`cat >> "$GITHUB_STEP_SUMMARY" <<EOF`). Any other body may run: a shell reads it, a pipe
 * passes it on, or a file it is written to may be run later; so it keeps its command places.
 */

const CAT = "cat";
const OPTION_PREFIX = "-";
const HEREDOC_OPERATORS: ReadonlySet<string> = new Set(["<<", "<<-"]);
/** Where printed text goes and is never run: the job summary of GitHub Actions, the devices. */
const PRINT_TARGETS: ReadonlySet<string> = new Set([
  "$GITHUB_STEP_SUMMARY",
  '"$GITHUB_STEP_SUMMARY"',
  `\${GITHUB_STEP_SUMMARY}`,
  `"\${GITHUB_STEP_SUMMARY}"`,
  "/dev/null",
  "/dev/stdout",
  "/dev/stderr",
]);
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
/** The start of a command substitution: `$(` or a backquote. */
const SUBSTITUTION_RE = /\$\(|`/;

/** Whether a redirection of a printing `cat` keeps its text from any command (above). */
const isPrintRedirect = (text: string, redirect: Redirect): boolean =>
  HEREDOC_OPERATORS.has(redirect.operator) ||
  PRINT_TARGETS.has(text.slice(redirect.target.span.start, redirect.target.span.end));

/** The here-document bodies of a command when it is a `cat` that only prints them. */
function printedBodies(text: string, command: Command): Span[] {
  if (command.kind !== "simple") {
    return [];
  }
  const words = command.words
    .map(({ span }) => text.slice(span.start, span.end))
    .filter((word) => !ASSIGNMENT_RE.test(word));
  const [program, ...rest] = words;
  const isCat = program === CAT && rest.every((word) => word.startsWith(OPTION_PREFIX));
  if (!isCat || !command.redirects.every((redirect) => isPrintRedirect(text, redirect))) {
    return [];
  }
  return command.redirects.flatMap(({ heredoc }) => {
    const body = heredoc?.body;
    if (body === undefined) {
      return [];
    }
    // An unquoted body runs its command substitutions (`$(npx …)`) as it is read.
    const isPlain =
      heredoc?.isQuoted === true || !SUBSTITUTION_RE.test(text.slice(body.start, body.end));
    return isPlain ? [body] : [];
  });
}

/** Whether an offset is inside one of the spans. */
export const isInSpans = (spans: readonly Span[], offset: number): boolean =>
  spans.some(({ start, end }) => offset >= start && offset < end);

/** The spans of the here-document bodies that a shell text's own commands only print. */
export function printedHeredocSpans(text: string): Span[] {
  const { body } = parseShell(text, lexShell({ text }).tokens);
  return body.flatMap(({ pipelines }) =>
    pipelines.flatMap(({ commands }) =>
      commands.length === 1 && commands[0] !== undefined ? printedBodies(text, commands[0]) : [],
    ),
  );
}
