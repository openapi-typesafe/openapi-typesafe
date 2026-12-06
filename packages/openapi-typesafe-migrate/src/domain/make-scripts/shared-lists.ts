import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { LexedWord, WordPart } from "../shell-lexer/word-parts.js";
import type { Pipeline, SimpleCommand } from "../shell-parser/shell-ast.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import type { Span } from "../source/span.js";

/**
 * Which commands of a pasted make value are read once for all its uses (ADR-048, step 5 review
 * round 3). A value is lexed and parsed once. The text around a use joins only the first and the
 * last pipeline of its top level (split by `;`, `&`, `&&`, `||` or a line break): the pipelines
 * between them read the same at every use, if they change nothing the reader follows elsewhere.
 * So they are shared when each is a pipeline of simple commands whose program is a plain name
 * on `SHARED_PROGRAMS`, with no command substitution, no here-document and no redirection but to
 * a file descriptor or /dev/null, in a value that defines no function or alias: such commands
 * write no file, define nothing and run no text. A use pastes the first pipeline, `STUB` in
 * place of the shared ones, and the last pipeline; the shared pipelines are read once, alone.
 */

/** The command a use reads in place of the shared pipelines: it does nothing. */
export const STUB = ":";

/**
 * Programs that read no file the script writes and write none that it reads, define nothing,
 * and run no argument as a command (`npx -c` is turned away below). `cd` changes only the
 * folder, which the reader does not follow within a script.
 */
const SHARED_PROGRAMS: ReadonlySet<string> = new Set([
  STUB,
  "true",
  "false",
  "test",
  "[",
  "echo",
  "printf",
  "cd",
  "mkdir",
  "rm",
  "touch",
  "chmod",
  "ls",
  "sleep",
  "npx",
]);
/** The fewest pipelines a value has when it has one to share: a first, a shared, a last. */
const MIN_SHARED_PIPELINES = 3;
/** `npx -c <command>` and `npx --call <command>` run their argument as a shell command. */
const NPX_CALL_RE = /^(?:-c|--call(?:=.*)?)$/;
/** A redirection target that is no file of the script: a descriptor, `-`, or /dev/null. */
const NO_FILE_TARGET_RE = /^(?:\d+|-|\/dev\/null)$/;
/** Text of a parameter expansion that runs a command (`${x:-$(cmd)}`). */
const COMMAND_IN_PARAMETER_RE = /\$\(|`/;
/**
 * Text that defines a function or an alias, redirects the whole script with `exec`, or opens a
 * here-document, whose body may begin inside the shared pipelines: then they may read otherwise.
 */
const SCRIPT_STATE_RE = /\(\s*\)|<<(?!<)|(?:^|[\s;&|({])(?:function|alias|exec)(?=[\s;&|)]|$)/;

/** The span of a pipeline, from its first command to the end of its last. */
function pipelineSpan(pipeline: Pipeline): Span {
  const first = pipeline.commands[0];
  const last = pipeline.commands.at(-1);
  return { start: first?.span.start ?? 0, end: last?.span.end ?? 0 };
}

/** Whether word parts run no command: no substitution, no arithmetic, no backquote. */
function runsNothing(text: string, parts: readonly WordPart[]): boolean {
  return parts.every((part) => {
    switch (part.kind) {
      case "literal":
      case "escape":
      case "single-quoted":
      case "hole":
        return true;
      case "double-quoted":
        return runsNothing(text, part.parts);
      case "param":
        return !COMMAND_IN_PARAMETER_RE.test(text.slice(part.body.start, part.body.end));
      default:
        return false;
    }
  });
}

const wordText = (text: string, word: LexedWord): string =>
  text.slice(word.span.start, word.span.end);

/** Whether a simple command is one a use may read in another text (above). */
function isSharedCommand(text: string, command: SimpleCommand): boolean {
  const [program, ...rest] = command.words;
  const isPlain = program?.parts.every((part) => part.kind === "literal") === true;
  const name = program === undefined ? "" : wordText(text, program);
  if (!isPlain || !SHARED_PROGRAMS.has(name)) {
    return false;
  }
  if (name === "npx" && rest.some((word) => NPX_CALL_RE.test(wordText(text, word)))) {
    return false;
  }
  return (
    command.words.every((word) => runsNothing(text, word.parts)) &&
    command.redirects.every(
      (redirect) =>
        redirect.heredoc === undefined && NO_FILE_TARGET_RE.test(wordText(text, redirect.target)),
    )
  );
}

/** Whether every command of a pipeline is a shared simple command (above). */
const isSharedPipeline = (text: string, pipeline: Pipeline): boolean =>
  pipeline.commands.every((command) => command.kind === "simple" && isSharedCommand(text, command));

/** The top-level pipelines of a text in order, or undefined when its state is not sure. */
function topPipelines(text: string, holes: readonly Span[]): readonly Pipeline[] | undefined {
  if (SCRIPT_STATE_RE.test(text)) {
    return undefined;
  }
  const { tokens } = lexShell({ text, holes });
  const pipelines = parseShell(text, tokens).body.flatMap((list) => list.pipelines);
  const isRead = pipelines.every((pipeline) =>
    pipeline.commands.every((command) => command.kind !== "unread"),
  );
  return isRead ? pipelines : undefined;
}

/**
 * The span of the pipelines of a value's text that its uses share (above): from the start of
 * the second top-level pipeline to the end of the one before the last; undefined when they are
 * fewer than three, the text does not parse whole, or one of them is not shared.
 */
export function sharedSpan(text: string, holes: readonly Span[]): Span | undefined {
  const pipelines = topPipelines(text, holes);
  if (pipelines === undefined || pipelines.length < MIN_SHARED_PIPELINES) {
    return undefined;
  }
  const shared = pipelines.slice(1, -1);
  if (!shared.every((pipeline) => isSharedPipeline(text, pipeline))) {
    return undefined;
  }
  return {
    start: pipelineSpan(shared[0] as Pipeline).start,
    end: pipelineSpan(shared.at(-1) as Pipeline).end,
  };
}

/** Whether a pipeline is the stub alone, at `at` of the text. */
function isStubAt(text: string, pipeline: Pipeline, at: number): boolean {
  const [command, ...more] = pipeline.commands;
  return (
    more.length === 0 &&
    command?.kind === "simple" &&
    command.redirects.length === 0 &&
    command.words.length === 1 &&
    command.span.start === at &&
    text.slice(at, at + STUB.length) === STUB &&
    command.words[0]?.span.end === at + STUB.length
  );
}

/**
 * The stubs of a use's text (by their offset) that are a top-level pipeline of their own. A
 * stub elsewhere (in quotes, in a group, in a function) stands where the shared pipelines are no
 * commands the shell runs alone, and so is every stub of a text whose state is not sure (it
 * defines a function or an alias, redirects itself with `exec`, opens a here-document).
 */
export function topLevelStubs(
  text: string,
  holes: readonly Span[],
  stubs: readonly number[],
): ReadonlySet<number> {
  const pipelines = stubs.length === 0 ? undefined : topPipelines(text, holes);
  if (pipelines === undefined) {
    return new Set();
  }
  const starts = new Map(pipelines.map((pipeline) => [pipelineSpan(pipeline).start, pipeline]));
  return new Set(
    stubs.filter((stub) => {
      const pipeline = starts.get(stub);
      return pipeline !== undefined && isStubAt(text, pipeline, stub);
    }),
  );
}
