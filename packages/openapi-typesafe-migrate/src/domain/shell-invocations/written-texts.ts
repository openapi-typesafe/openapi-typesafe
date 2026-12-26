import { commandRoles } from "../command-roles.js";
import { HERE_STRING } from "../shell-lexer/shell-syntax.js";
import type { Span } from "../source/span.js";
import { type ConsumerKind, consumerKind, inputHoles } from "./data-sinks.js";
import {
  heredocScript,
  heredocsOf,
  type PipedCommand,
  type PipedCommands,
  readsOwnInput,
  writesInput,
} from "./heredoc-script-texts.js";
import type { NestedScript } from "./nested-scripts.js";
import {
  echoWritten,
  joinedText,
  printfWritten,
  textSpan,
  unreadOf,
  type WritingCommand,
  type Written,
  writesVariable,
} from "./producer-texts.js";
import { derivedScript, type ScriptSpan, type ScriptText } from "./script-text.js";
import { passesInput, readsScriptInput } from "./second-shells.js";

/**
 * The texts that reach a second shell (ADR-048), modelled once. The sink: a shell that reads
 * its input (`… | sh`, through `cat` and `tee`), a substitution whose value is a script (given
 * to eval, `sh -c` or a variable, or read by `sh <<<` and `sh < <(…)`), and `printf -v`. The
 * producer: the command whose output reaches it, whose text is modelled (`echo`, `printf`,
 * `cat <<EOF`) or else unread. A group or subshell is unread as a whole.
 */

/**
 * A text that a command writes, and where that command is in its script: the backquote that
 * holds it, for a command of a backquote's script (`retagged`), so a hole finds it there.
 */
export interface CommandOutput {
  readonly script: ScriptText;
  readonly body: Span;
  readonly written: Written;
}

/** Outputs of a backquote's script, placed at the backquote in the script that holds it. */
export const retagged = (outputs: readonly CommandOutput[], script: ScriptText, body: Span) =>
  outputs.map((output) => ({ ...output, script, body }));

const ECHO = "echo";
const PRINTF = "printf";

/** The here-documents that `cat` writes unchanged, as the shell writes them. */
export function heredocWritten(script: ScriptText, piped: PipedCommand): Written[] {
  return heredocsOf(piped.command).flatMap((heredoc): Written[] => {
    const [nested] = heredocScript(script, heredoc);
    const text = nested === undefined ? undefined : nestedText(script, nested);
    return text === undefined ? [] : [{ kind: "text", text, words: [] }];
  });
}

/** The here-strings of a command as the shell writes them. */
export function hereStringWritten(script: ScriptText, piped: PipedCommand): Written[] {
  const { command, words } = piped;
  if (command.kind !== "simple" || words === undefined) {
    return [];
  }
  const writing: WritingCommand = { script, span: command.span, lexed: command.words, words };
  return (
    command.redirects
      // A here-string with a substitution is data where its output is (`inputHoles`), read once.
      .filter(
        (redirect) => redirect.operator === HERE_STRING && inputHoles([redirect]).length === 0,
      )
      .flatMap((redirect) => joinedText(writing, [redirect.target]))
  );
}

/** What a command reads by its redirections: its here-documents and here-strings, as written. */
export const inputWritten = (script: ScriptText, piped: PipedCommand): Written[] => [
  ...heredocWritten(script, piped),
  ...hereStringWritten(script, piped),
];

/** A here-document's script as a span of its own text. */
function nestedText(script: ScriptText, nested: NestedScript): ScriptSpan | undefined {
  if (nested.kind === "span") {
    return textSpan(script, nested.span);
  }
  if (nested.kind !== "derived") {
    return undefined;
  }
  const derived = derivedScript(script, nested.expanded, nested.isNamedInPlace);
  return textSpan(derived, { start: 0, end: derived.text.length });
}

/** What a command of a pipeline writes on its output. */
export function writtenBy(script: ScriptText, piped: PipedCommand, isXpgEcho: boolean): Written[] {
  const { command, words } = piped;
  if (command.kind === "unread") {
    return [];
  }
  if (command.kind !== "simple") {
    return [{ kind: "unread", text: textSpan(script, command.span) }];
  }
  const program = words === undefined ? undefined : commandRoles(words).program;
  if (words === undefined || program === undefined || writesVariable(words, program)) {
    return [];
  }
  const writing: WritingCommand = { script, span: command.span, lexed: command.words, words };
  const name = words[program]?.value;
  if (name === ECHO) {
    return echoWritten(writing, program, isXpgEcho);
  }
  if (name === PRINTF) {
    return printfWritten(writing, program);
  }
  if (writesInput(piped)) {
    return inputWritten(script, piped);
  }
  // A program that changes what it reads (`sed … <<EOF`, `cat -n <<< …`) writes a text the
  // tool does not model: its input, unread.
  const input = inputWritten(script, piped).flatMap((written): Written[] =>
    written.kind === "text" ? [{ kind: "unread", text: written.text }] : [written],
  );
  return [unreadOf(writing), ...input];
}

/** What `printf -v` writes into a variable. */
function variableWritten(script: ScriptText, piped: PipedCommand): Written[] {
  const { command, words } = piped;
  const program = words === undefined ? undefined : commandRoles(words).program;
  if (command.kind !== "simple" || words === undefined || program === undefined) {
    return [];
  }
  const writing: WritingCommand = { script, span: command.span, lexed: command.words, words };
  return words[program]?.value === PRINTF && writesVariable(words, program)
    ? printfWritten(writing, program)
    : [];
}

/** What a command of a pipe does with what it reads. */
export function consumerOf(piped: PipedCommand | undefined): ConsumerKind {
  if (piped === undefined || piped.command.kind === "unread") {
    return "drop";
  }
  return piped.words === undefined
    ? "unknown"
    : consumerKind(piped.words, readsOwnInput(piped.command));
}

/**
 * What reaches the command at `index` of a pipe: what its producer writes, past the commands
 * that pass it on; past a filter (`sed`, `rev`), the text from the producer to the filter is
 * unread. Nothing for a pipe that starts with `cat` alone, which reads the script's input.
 */
function reaching(
  script: ScriptText,
  commands: PipedCommands,
  index: number,
  isXpgEcho: boolean,
): Written[] {
  let at = index;
  let isFiltered = false;
  for (
    let kind = consumerOf(commands[at]);
    at > 0 && (kind === "pass" || kind === "filter");
    kind = consumerOf(commands[at])
  ) {
    isFiltered ||= kind === "filter";
    at -= 1;
  }
  // `at` stays in the pipeline: the walk above stops at its first command at the latest.
  const producer = commands[at] ?? commands[0];
  if (
    consumerOf(producer) === "pass" &&
    producer.words !== undefined &&
    passesInput(producer.words, false)
  ) {
    return [];
  }
  if (!isFiltered) {
    return writtenBy(script, producer, isXpgEcho);
  }
  const end = (commands[index] ?? producer).command.span.end;
  return [{ kind: "unread", text: textSpan(script, { start: producer.command.span.start, end }) }];
}

/**
 * The texts of a pipeline: what its output writes, for a substitution that holds it, and what
 * reaches a second shell in it (a pipe into a shell, `printf -v`). `cat <<EOF | sh` is read as
 * a script already (`heredocScripts`).
 */
export function pipelineWritten(
  script: ScriptText,
  commands: PipedCommands,
  isXpgEcho: boolean,
): { readonly outputs: CommandOutput[]; readonly written: Written[] } {
  const written = commands.flatMap((current, index) => {
    const isSink = index > 0 && current.words !== undefined && readsScriptInput(current.words);
    const previous = commands[index - 1];
    // `cat <<EOF | sh` is a here-document script already.
    const isRead = isSink && previous !== undefined && !writesInput(previous);
    const piped = isRead ? reaching(script, commands, index - 1, isXpgEcho) : [];
    return [...variableWritten(script, current), ...piped];
  });
  const last = commands.at(-1) ?? commands[0];
  const body = { start: commands[0].command.span.start, end: last.command.span.end };
  const outputs = reaching(script, commands, commands.length - 1, isXpgEcho).map((text) => ({
    script,
    body,
    written: text,
  }));
  return { outputs, written };
}

/** The first index of `outputs`, sorted by start, whose command starts at `start` on. */
function firstFrom(outputs: readonly CommandOutput[], start: number): number {
  let [low, high] = [0, outputs.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((outputs[middle] as CommandOutput).body.start < start) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * The texts that fill scripts: for each filling expansion, what the commands in it write, or
 * else the expansion's own text. The expansion's text holds words before quote removal, so it
 * is not read where a written text is; the visitor reads the other commands in it. Unread
 * output fills only a script that runs (`isRun`): the value of a variable that nothing runs,
 * or of a quoted command line, is read where the tool models it, as before.
 */
export function filledTexts<Hole extends ScriptSpan>(
  filled: readonly Hole[],
  outputs: readonly CommandOutput[],
  isRun: (hole: Hole) => boolean,
): Written[] {
  const sorted = byStart(outputs);
  return filled.flatMap((hole): Written[] => {
    const inside = writtenInside(sorted, hole, (written) => written.kind === "text" || isRun(hole));
    return inside.length > 0 ? inside : [{ kind: "text", text: hole, words: [] }];
  });
}

/** Outputs sorted by the start of their commands. */
const byStart = (outputs: readonly CommandOutput[]): CommandOutput[] =>
  [...outputs].sort((left, right) => left.body.start - right.body.start);

/** What the commands inside a hole write, of the outputs sorted by start, that `accepts`. */
function writtenInside(
  sorted: readonly CommandOutput[],
  hole: ScriptSpan,
  accepts: (written: Written) => boolean,
): Written[] {
  const inside: Written[] = [];
  for (let index = firstFrom(sorted, hole.local.start); index < sorted.length; index++) {
    const output = sorted[index] as CommandOutput;
    if (output.body.start >= hole.local.end) {
      break;
    }
    const isInside = output.script === hole.script && output.body.end <= hole.local.end;
    if (isInside && accepts(output.written)) {
      inside.push(output.written);
    }
  }
  return inside;
}

/** The modelled texts that the commands in data holes write: data that may run. */
export function dataFilled(holes: readonly ScriptSpan[], outputs: readonly CommandOutput[]) {
  const sorted = byStart(outputs);
  return holes.flatMap((hole) => writtenInside(sorted, hole, (written) => written.kind === "text"));
}

/** The written texts split for the policy: modelled texts, unread ones, and their words. */
export function writtenParts(texts: readonly Written[]) {
  return {
    filled: texts.flatMap((text) => (text.kind === "text" ? [text.text] : [])),
    writers: texts.flatMap((text) => (text.kind === "unread" ? [text.text] : [])),
    anchors: texts.flatMap((text) => (text.kind === "text" ? text.words : [])),
  };
}
