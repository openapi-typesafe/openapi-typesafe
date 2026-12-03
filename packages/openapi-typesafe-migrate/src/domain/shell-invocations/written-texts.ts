import { commandRoles } from "../command-roles.js";
import { passesThrough } from "../heredoc-scripts.js";
import type { Span } from "../source/span.js";
import { heredocScript, heredocsOf, type PipedCommand } from "./heredoc-script-texts.js";
import type { NestedScript } from "./nested-scripts.js";
import {
  echoWritten,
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
function heredocWritten(script: ScriptText, piped: PipedCommand): Written[] {
  return heredocsOf(piped.command).flatMap((heredoc): Written[] => {
    const [nested] = heredocScript(script, heredoc);
    const text = nested === undefined ? undefined : nestedText(script, nested);
    return text === undefined ? [] : [{ kind: "text", text, words: [] }];
  });
}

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

/** Whether a command is `cat` with here-documents, which a pipe gives on as they are. */
const isHeredocCat = (piped: PipedCommand): boolean =>
  piped.words !== undefined && passesThrough(piped.words) && heredocsOf(piped.command).length > 0;

/** What a command of a pipeline writes on its output. */
function writtenBy(script: ScriptText, piped: PipedCommand, isXpgEcho: boolean): Written[] {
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
  return isHeredocCat(piped) ? heredocWritten(script, piped) : [unreadOf(writing)];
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

/** Whether a command of a pipe writes what it reads. */
const passesOn = (piped: PipedCommand | undefined): boolean =>
  piped?.words !== undefined && passesInput(piped.words, heredocsOf(piped.command).length > 0);

/** The command whose output reaches the one at `index`, past the commands that pass it on. */
function producerOf(commands: readonly PipedCommand[], index: number): PipedCommand | undefined {
  let at = index;
  while (at > 0 && passesOn(commands[at])) {
    at -= 1;
  }
  return passesOn(commands[at]) ? undefined : commands[at];
}

/**
 * The texts of a pipeline: what its output writes, for a substitution that holds it, and what
 * reaches a second shell in it (a pipe into a shell, `printf -v`). `cat <<EOF | sh` is read as
 * a script already (`heredocScripts`).
 */
export function pipelineWritten(
  script: ScriptText,
  commands: readonly PipedCommand[],
  isXpgEcho: boolean,
): { readonly outputs: CommandOutput[]; readonly written: Written[] } {
  const written = commands.flatMap((current, index) => {
    const isSink = index > 0 && current.words !== undefined && readsScriptInput(current.words);
    const producer = isSink ? producerOf(commands, index - 1) : undefined;
    const piped =
      producer === undefined || isHeredocCat(producer)
        ? []
        : writtenBy(script, producer, isXpgEcho);
    return [...variableWritten(script, current), ...piped];
  });
  const last = producerOf(commands, commands.length - 1);
  const outputs = (last === undefined ? [] : writtenBy(script, last, isXpgEcho)).map((text) => ({
    script,
    body: (last as PipedCommand).command.span,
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
  const sorted = [...outputs].sort((left, right) => left.body.start - right.body.start);
  return filled.flatMap((hole): Written[] => {
    const inside: Written[] = [];
    for (let index = firstFrom(sorted, hole.local.start); index < sorted.length; index++) {
      const output = sorted[index] as CommandOutput;
      if (output.body.start >= hole.local.end) {
        break;
      }
      const isFilling = output.written.kind === "text" || isRun(hole);
      if (output.script === hole.script && output.body.end <= hole.local.end && isFilling) {
        inside.push(output.written);
      }
    }
    return inside.length > 0 ? inside : [{ kind: "text", text: hole, words: [] }];
  });
}

/** The written texts split for the policy: modelled texts, unread ones, and their words. */
export function writtenParts(texts: readonly Written[]) {
  return {
    filled: texts.flatMap((text) => (text.kind === "text" ? [text.text] : [])),
    writers: texts.flatMap((text) => (text.kind === "unread" ? [text.text] : [])),
    anchors: texts.flatMap((text) => (text.kind === "text" ? text.words : [])),
  };
}
