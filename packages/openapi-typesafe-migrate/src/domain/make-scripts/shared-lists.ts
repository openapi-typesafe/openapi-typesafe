import { readerEffects } from "../shell-invocations/script-effects.js";
import { lexShell } from "../shell-lexer/shell-lexer.js";
import type { LexedWord } from "../shell-lexer/word-parts.js";
import { commandEffects, plainValue } from "../shell-parser/command-effects.js";
import {
  type Command,
  type CommandList,
  hasCommands,
  type Pipeline,
  type SimpleCommand,
} from "../shell-parser/shell-ast.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import { shellScript } from "../shell-scripts.js";
import type { Span } from "../source/span.js";
import { type FlowGroup, joinedFlow, type SharedFlow, sharedFlow } from "./shared-flows.js";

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
 * pipelines depend on. What they do to files (runs, possible copies) reaches the use's reader as
 * a summary of the keys it touches (shared-flows.ts), so no use pastes them again for it.
 */

/** The command a use reads in place of the shared pipelines: it does nothing. */
export const STUB = ":";

/** The fewest pipelines a value has when it has one to share: a first, a shared, a last. */
const MIN_SHARED_PIPELINES = 3;
const HEREDOC_BODIES = "heredoc-bodies";

/** The shared pipelines of a value: their span, and what they do to data (shared-flows.ts). */
export interface SharedPipelines {
  readonly span: Span;
  readonly flow: SharedFlow;
}

/** A stub in a use's text, with what the shared pipelines it stands for do to data. */
export interface UseStub {
  readonly at: number;
  readonly flow: SharedFlow;
}

/** The span of a pipeline, from its first command to the end of its last. */
function pipelineSpan(pipeline: Pipeline): Span {
  const [first] = pipeline.commands;
  const last = pipeline.commands.at(-1) ?? first;
  return { start: first.span.start, end: last.span.end };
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
  const listed = list?.flatMap((andOr) => [...andOr.pipelines]) ?? [];
  // An empty pipeline (`time` alone) has no span to bound the shared text by.
  const pipelines = listed.every(hasCommands) ? listed : [];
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
  return reader.isWriting ? undefined : { span, flow: sharedFlow(reader.runKeys, reader.copies) };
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
  // An empty pipeline (`time` alone) is no stub and runs no line.
  const pipelines = list.flatMap((andOr) => andOr.pipelines.filter(hasCommands));
  const nested = pipelines.flatMap((pipeline) => {
    const [command, ...more] = pipeline.commands;
    const isAlone = command?.kind === "simple" && more.length === 0;
    const body =
      isAlone && command.redirects.length === 0 ? shellLineBody(text, command) : undefined;
    const inner = body === undefined ? undefined : parsedText(text, holes, body);
    return inner?.flatMap((andOr) => andOr.pipelines.filter(hasCommands)) ?? [];
  });
  const all = [...pipelines, ...nested];
  return commandEffects(text, commandsOf(all)).isReshaping ? undefined : all;
}

/**
 * The stubs of a use's text (by their offset) that stand for their shared pipelines (above), each
 * with the part of their flow that meets the keys the text touches (shared-flows.ts): a pipeline
 * of its own at the top level, or in a `sh -c` line the shell runs as written, in a text with no
 * here-document and nothing that changes how later commands read. Any other stub, in quotes, a
 * group or a pipe, stands where the shared pipelines would not run alone: that use pastes the
 * whole value.
 */
export function heldStubs(
  text: string,
  holes: readonly Span[],
  stubs: readonly UseStub[],
): ReadonlyMap<number, FlowGroup> {
  const places = stubs.length === 0 ? undefined : stubPlaces(text, holes);
  if (places === undefined) {
    return new Map();
  }
  const starts = new Map(places.map((pipeline) => [pipelineSpan(pipeline).start, pipeline]));
  const reader = readerEffects(text, holes);
  const touched = new Set([...reader.readKeys, ...reader.writtenKeys]);
  const held = stubs.filter((stub) => {
    const pipeline = starts.get(stub.at);
    return pipeline !== undefined && isStubAt(text, pipeline, stub.at);
  });
  return new Map(held.map((stub) => [stub.at, joinedFlow(stub.flow, touched)]));
}
