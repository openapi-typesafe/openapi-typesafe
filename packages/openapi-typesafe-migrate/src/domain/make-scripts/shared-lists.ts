import {
  EVERY_FILE,
  functionKey,
  isFileKey,
  isUnplainWord,
} from "../shell-invocations/data-destinations.js";
import { readerEffects } from "../shell-invocations/script-effects.js";
import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { LexedWord } from "../shell-lexer/word-parts.js";
import { commandEffects, plainValue } from "../shell-parser/command-effects.js";
import type { Command, CommandList, Pipeline, SimpleCommand } from "../shell-parser/shell-ast.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import { shellScript } from "../shell-scripts.js";
import type { Span } from "../source/span.js";

/**
 * Which pipelines of a pasted make value are read once for all its uses (ADR-048, step 5 review
 * rounds 3 and 4). The text around a use joins only the first and the last top-level pipeline
 * of a value (split by `;`, `&`, `&&`, `||` or a line break). The pipelines between them read
 * the same at every use when they neither change nor read the state of the shell: their effect
 * summary, of the language (shell-parser/command-effects.ts) and of the programs the reader
 * knows (shell-invocations/script-effects.ts), is empty, whatever programs they run. A use
 * pastes the first pipeline, `STUB` in place of the shared ones and the last pipeline; the
 * shared pipelines are read once, alone. Each use is checked (`heldStubs`): the stub must be a
 * command of its own, in a text that changes no name, function, code or output the shared
 * pipelines depend on.
 */

/** The command a use reads in place of the shared pipelines: it does nothing. */
export const STUB = ":";

/** The fewest pipelines a value has when it has one to share: a first, a shared, a last. */
const MIN_SHARED_PIPELINES = 3;
const HEREDOC_BODIES = "heredoc-bodies";

/** What shared pipelines read and may write, as the reader reads them (script-effects.ts). */
export interface SharedKeys {
  /** The keys they read or run: files, and the functions of their programs. */
  readonly names: ReadonlySet<string>;
  /** The keys of the files they may copy into. */
  readonly writes: ReadonlySet<string>;
}

/** The shared pipelines of a value: their span, and what they read and may write. */
export interface SharedPipelines extends SharedKeys {
  readonly span: Span;
}

/** A stub in a use's text, with what the shared pipelines it stands for read and write. */
export interface UseStub extends SharedKeys {
  readonly at: number;
}

/** The span of a pipeline, from its first command to the end of its last. */
function pipelineSpan(pipeline: Pipeline): Span {
  const first = pipeline.commands[0];
  const last = pipeline.commands.at(-1);
  return { start: first?.span.start ?? 0, end: last?.span.end ?? 0 };
}

const commandsOf = (pipelines: readonly Pipeline[]): Command[] =>
  pipelines.flatMap((pipeline) => [...pipeline.commands]);

/** The parsed top level of a text, or undefined when it holds a here-document. */
function parsedText(text: string, holes: readonly Span[], span?: Span): CommandList | undefined {
  const { tokens } = lexShell(span === undefined ? { text, holes } : { text, holes, span });
  if (tokens.some((token) => token.kind === HEREDOC_BODIES)) {
    return undefined;
  }
  const options = span === undefined ? undefined : { end: span.end };
  return parseShell(text, tokens, options).body;
}

/** The holes of a text within a span, from the span's start. */
const holesIn = (holes: readonly Span[], span: Span): Span[] =>
  holes
    .filter((hole) => hole.start >= span.start && hole.end <= span.end)
    .map((hole) => ({ start: hole.start - span.start, end: hole.end - span.start }));

/**
 * The pipelines of a value's text that its uses share (above): from the start of the second
 * top-level pipeline to the end of the one before the last; undefined when they are fewer than
 * three, the text holds a here-document or changes how later commands read, or one of them
 * has an effect.
 */
export function sharedPipelines(text: string, holes: readonly Span[]): SharedPipelines | undefined {
  const list = parsedText(text, holes);
  const pipelines = list?.flatMap((andOr) => [...andOr.pipelines]) ?? [];
  if (
    pipelines.length < MIN_SHARED_PIPELINES ||
    commandEffects(text, commandsOf(pipelines)).isReshaping
  ) {
    return undefined;
  }
  const shared = commandsOf(pipelines.slice(1, -1));
  const effects = commandEffects(text, shared);
  if (effects.isWriting || effects.isReading) {
    return undefined;
  }
  const span = {
    start: pipelineSpan(pipelines[1] as Pipeline).start,
    end: pipelineSpan(pipelines.at(-2) as Pipeline).end,
  };
  const reader = readerEffects(text.slice(span.start, span.end), holesIn(holes, span));
  return reader.isWriting
    ? undefined
    : { span, names: reader.readKeys, writes: reader.writtenKeys };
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
 * The body of the command line that a top-level `sh -c` runs, when the shell reads it as
 * written: quoted whole, with nothing in it that the outer shell expands or unescapes first.
 */
function shellLineBody(text: string, command: SimpleCommand): Span | undefined {
  const words = command.words.map((word) => ({ word, value: plainValue(text, word) ?? "" }));
  const script = shellScript(words)?.word;
  const [part, ...more] = script?.parts ?? [];
  const isQuoted = part?.kind === "single-quoted" || part?.kind === "double-quoted";
  return isQuoted && more.length === 0 && plainValue(text, script as LexedWord) !== undefined
    ? part.body
    : undefined;
}

/**
 * The top-level pipelines of a text, and those of each `sh -c` line it runs as written. Such a
 * line counts only when its shell is a pipeline of its own with no redirection: what the line's
 * commands print is then the script's own output, as at the top level.
 */
function stubPlaces(text: string, holes: readonly Span[]): Pipeline[] | undefined {
  const list = parsedText(text, holes);
  if (list === undefined) {
    return undefined;
  }
  const pipelines = list.flatMap((andOr) => [...andOr.pipelines]);
  const nested = pipelines.flatMap((pipeline) => {
    const [command, ...more] = pipeline.commands;
    const isAlone = command?.kind === "simple" && more.length === 0;
    const body =
      isAlone && command.redirects.length === 0 ? shellLineBody(text, command) : undefined;
    const inner = body === undefined ? undefined : parsedText(text, holes, body);
    return inner?.flatMap((andOr) => [...andOr.pipelines]) ?? [];
  });
  const all = [...pipelines, ...nested];
  return commandEffects(text, commandsOf(all)).isReshaping ? undefined : all;
}

/** Whether a key may be any file: every file, or a file whose name is not known as written. */
const isAnyFile = (key: string): boolean =>
  key === EVERY_FILE || (isFileKey(key) && isUnplainWord(key));

/**
 * Whether two sets of keys may meet: a key in both, or a file whose name is not known as
 * written (`> "$out"`, data-destinations.ts `isUnplainWord`) on one side and a file on the other.
 */
function isMeeting(first: ReadonlySet<string>, second: ReadonlySet<string>): boolean {
  const holdsFile = (keys: ReadonlySet<string>): boolean => [...keys].some(isFileKey);
  return (
    [...first].some((key) => second.has(key) || (isAnyFile(key) && holdsFile(second))) ||
    [...second].some((key) => isAnyFile(key) && holdsFile(first))
  );
}

/**
 * The stubs of a use's text (by their offset) that stand for their shared pipelines (above): a
 * pipeline of its own at the top level, or in a `sh -c` line the shell runs as written, in a
 * text with no here-document, nothing that changes how later commands read, no function or file
 * written that the shared pipelines read, and no file read that they may write. Any other stub,
 * in quotes, a group or a pipe, stands where the shared pipelines would not run alone: that use
 * pastes the whole value.
 */
export function heldStubs(
  text: string,
  holes: readonly Span[],
  stubs: readonly UseStub[],
): ReadonlySet<number> {
  const places = stubs.length === 0 ? undefined : stubPlaces(text, holes);
  if (places === undefined) {
    return new Set();
  }
  const starts = new Map(places.map((pipeline) => [pipelineSpan(pipeline).start, pipeline]));
  const reader = readerEffects(text, holes);
  const written = new Set([...reader.writtenKeys, ...[...reader.functions].map(functionKey)]);
  const isTouched = (stub: UseStub): boolean =>
    isMeeting(stub.names, written) || isMeeting(stub.writes, reader.readKeys);
  return new Set(
    stubs
      .filter((stub) => {
        const pipeline = starts.get(stub.at);
        return pipeline !== undefined && isStubAt(text, pipeline, stub.at) && !isTouched(stub);
      })
      .map(({ at }) => at),
  );
}
