import { lexShell, nestedTokens } from "../shell-lexer/shell-lexer.js";
import type { ShellToken } from "../shell-lexer/word-parts.js";
import { NestedSyntax } from "../shell-parser/nested-syntax.js";
import {
  type Command,
  type CommandList,
  type CoprocCommand,
  compoundLists,
  compoundWords,
  type FunctionDefinition,
  type Pipeline,
  type Redirect,
  type SimpleCommand,
  type Unread,
  type UnreadReason,
} from "../shell-parser/shell-ast.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { readOnAfter } from "./array-list-errors.js";
import { runFileKeys, variableKey } from "./data-destinations.js";
import { type InvocationReads, seedFlows } from "./data-flow.js";
import { outputTargets } from "./data-safety.js";
import { dataHoles, inputHoles } from "./data-sinks.js";
import { pipelineData } from "./data-texts.js";
import type { Descriptors } from "./descriptors.js";
import {
  addFilled,
  addInvocation,
  emptyFound,
  type Found,
  type FoundInvocations,
  foundInvocations,
  type Reading,
} from "./found-invocations.js";
import { heredocExpansions, heredocScripts, type PipedCommand } from "./heredoc-script-texts.js";
import { itemValues } from "./literal-words.js";
import { expansionScripts, heldNames, type NestedScript, nestedScripts } from "./nested-scripts.js";
import { joinedText, setsXpgEcho, textSpan } from "./producer-texts.js";
import {
  flowContext,
  functionBody,
  hasRedirects,
  nestedReading,
  outsideOf,
  pipelineTables,
  processInputs,
} from "./reading-flow.js";
import { bridgedWord, derivedScript, holesWithin, placeOf, sourceScript } from "./script-text.js";
import { hereStringScripts, inputScriptHoles } from "./second-shells.js";
import { pipelineWritten, retagged } from "./written-texts.js";

export type {
  Found,
  FoundInvocations,
  Invocation,
  Reading,
  UnreadText,
} from "./found-invocations.js";
export { emptyFound, foundInvocations } from "./found-invocations.js";
export type { ScriptSpan } from "./script-text.js";

/**
 * The InvocationFinder of ADR-048: one visitor over the shell AST that finds every simple command
 * of a text, those of the scripts inside its words and here-documents too, in the order of the
 * text. A part that is not read (a syntax error, or past the depth limit) is listed as unread,
 * so the policy can give it a step.
 */

/**
 * How deep scripts inside words are read (`$($($(…)))`, `sh -c "sh -c '…'"`). Each level is
 * lexed once, but text nested deeper than real scripts nest is not read: it gets a step.
 */
export const MAX_SCRIPT_DEPTH = 16;

function addUnread(found: Found, reading: Reading, span: Span, reason: UnreadReason): void {
  const text = reading.script.text.slice(span.start, span.end);
  const { script } = reading;
  found.unread.push({ script, local: span, span: placeOf(script, span), text, reason });
}

/**
 * Lists the text bash does not run as unread. After an operator in an array list bash runs the
 * next lines (array-list-errors.ts): they are lexed again and read as a script of their own,
 * one level deeper, so a chain of such errors is bounded by the depth limit.
 */
function visitUnread(found: Found, reading: Reading, unread: Unread): void {
  const resume = readOnAfter(reading.script.text, reading.lexed, unread);
  if (resume === undefined) {
    addUnread(found, reading, unread.span, unread.reason);
    return;
  }
  addUnread(found, reading, { start: unread.span.start, end: resume }, unread.reason);
  const rest = { start: resume, end: unread.span.end };
  const holes = holesWithin(reading.script, rest);
  const lexed = lexShell({ text: reading.script.text, span: rest, holes });
  readTokens(found, { ...reading, lexed, depth: reading.depth + 1 }, lexed.tokens, rest);
}

/** Reads a script inside a word or here-document, one level deeper. */
function readNested(found: Found, reading: Reading, nested: NestedScript): void {
  const depth = reading.depth + 1;
  if (nested.kind === "part") {
    const lexed = nested.lexed ?? reading.lexed;
    const tokens = nestedTokens(lexed, nested.part);
    const outside = outsideOf(reading, nested.part);
    readTokens(found, { ...reading, lexed, depth, ...outside }, tokens, nested.part.body);
  } else if (nested.kind === "span" || nested.kind === "words") {
    const { span } = nested;
    const holes = holesWithin(reading.script, span);
    const lexed = lexShell({ text: reading.script.text, span, holes });
    const isWordText = nested.kind === "span" || reading.isWordText;
    const deeper = { ...reading, lexed, depth, isWordText, ...outsideOf(reading, undefined) };
    if (nested.kind === "span") {
      readTokens(found, deeper, lexed.tokens, span);
    } else {
      readWords(found, deeper, lexed.tokens, span);
    }
  } else {
    addFilled(found, reading, nested);
    const script = derivedScript(reading.script, nested.expanded, nested.isNamedInPlace);
    const lexed = lexShell({ text: script.text, holes: script.holes });
    const syntax = new NestedSyntax(script.text, parseShell);
    const before = found.outputs.length;
    const { sink } = nested;
    const arrayName = sink?.kind === "variable" && sink.isArray === true ? sink.name : undefined;
    const heldBy = [...(reading.heldBy ?? []), ...heldNames(nested)];
    readTokens(found, { script, lexed, depth, syntax, arrayName, heldBy }, lexed.tokens, {
      start: 0,
      end: script.text.length,
    });
    if (nested.backquote !== undefined) {
      const inside = found.outputs.splice(before);
      found.outputs.push(...retagged(inside, reading.script, nested.backquote));
    }
  }
}

function readAll(found: Found, reading: Reading, scripts: readonly NestedScript[]): void {
  for (const nested of scripts) {
    readNested(found, reading, nested);
  }
}

/**
 * Reads the expansions in the words of a span that holds no commands (arithmetic, the body of a
 * parameter expansion); past the depth limit, the span is unread.
 */
function readWords(found: Found, reading: Reading, tokens: readonly ShellToken[], span: Span) {
  if (reading.depth > MAX_SCRIPT_DEPTH) {
    addUnread(found, reading, span, "depth");
    return;
  }
  for (const token of tokens) {
    if (token.kind === "word") {
      readAll(found, reading, expansionScripts(reading.script, token.parts));
    }
  }
}

/** The scripts in the targets of redirections (`> "$(dirname "$0")/out"`). */
const redirectScripts = (reading: Reading, redirects: readonly Redirect[]): NestedScript[] =>
  redirects.flatMap((redirect) => expansionScripts(reading.script, redirect.target.parts));

/** Visits a simple command: the command, then the scripts in its words. */
function visitSimple(found: Found, reading: Reading, command: SimpleCommand): ShellCommand {
  const words = command.words.map((word) => bridgedWord(reading.script, word));
  if (words.length > 0) {
    addInvocation(found, reading, command.words, words);
  }
  const scripts = [
    ...nestedScripts(reading.script, command.words, words),
    ...redirectScripts(reading, command.redirects),
    ...hereStringScripts(reading.script, command, words),
  ];
  const inputs = processInputs(reading.script.text, command);
  for (const nested of scripts) {
    readNested(found, nestedReading(reading, inputs, nested), nested);
  }
  const run = { kind: "run" } as const;
  const data = { kind: "data" } as const;
  const holes = [
    ...inputScriptHoles(command, words).map((span) => ({
      ...textSpan(reading.script, span),
      sink: run,
    })),
    ...dataHoles(command, words).map((span) => ({ ...textSpan(reading.script, span), sink: data })),
  ];
  found.filled.push(...holes);
  found.flow.runKeys.push(...runFileKeys(words, command.redirects, reading.script.text));
  if (reading.arrayName !== undefined) {
    const writing = { script: reading.script, span: command.span, lexed: command.words, words };
    const texts = joinedText(writing, itemValues(reading.script.text, command.words));
    found.flow.keyed.push({ key: variableKey(reading.arrayName), texts });
  }
  return words;
}

/** Visits a function or a coproc: a function's output goes where its callers send it. */
function visitFunction(
  found: Found,
  reading: Reading,
  command: FunctionDefinition | CoprocCommand,
): void {
  const { name } = command;
  const functionName =
    command.kind === "function" && name !== undefined
      ? reading.script.text.slice(name.span.start, name.span.end)
      : undefined;
  if (name !== undefined && reading.script === found.source) {
    found.uses.functionNames.push(name.span);
  }
  visitCommand(found, functionBody(reading, functionName, command.body), command.body);
}

/** Visits a command; gives the words of a simple command for the pipe after it. */
function visitCommand(found: Found, reading: Reading, command: Command): ShellCommand | undefined {
  if (command.kind === "simple") {
    return visitSimple(found, reading, command);
  }
  if (command.kind === "unread") {
    visitUnread(found, reading, command);
    return undefined;
  }
  if (command.kind === "function" || command.kind === "coproc") {
    visitFunction(found, reading, command);
    return undefined;
  }
  if (reading.script === found.source) {
    found.uses.targets.push(...outputTargets(command.redirects));
  }
  // In the order of the text: the words a compound command expands, its lists, its redirections.
  for (const word of compoundWords(command)) {
    readAll(found, reading, expansionScripts(reading.script, word.parts));
  }
  // The lists of a compound may run or not, so an `exec` in them may change nothing.
  for (const list of compoundLists(command)) {
    visitList(found, { ...reading, isConditional: true }, list);
  }
  readAll(found, reading, redirectScripts(reading, command.redirects));
  // A loop or group may run what it reads (`while read l; do sh -c "$l"; done < <(…)`).
  const data = { kind: "data" } as const;
  const holes = inputHoles(command.redirects).map((span) => ({
    ...textSpan(reading.script, span),
    sink: data,
  }));
  found.filled.push(...holes);
  return undefined;
}

/** Visits the commands of a pipeline, and the here-documents they run as scripts. */
function visitPipeline(found: Found, reading: Reading, pipeline: Pipeline): void {
  const commands: PipedCommand[] = [];
  const { tables, inputs } = pipelineTables(found, reading, pipeline);
  for (const [index, command] of pipeline.commands.entries()) {
    const isPiped = index < pipeline.commands.length - 1 || hasRedirects(command);
    const { out: output, err: errors } = tables[index] as Descriptors;
    const piped = isPiped ? { ...reading, isPiped, output, errors } : reading;
    const isSubshell = pipeline.commands.length > 1 || reading.isSubshell === true;
    const inner = { ...piped, processInput: inputs[index], isSubshell };
    const current = { command, words: visitCommand(found, inner, command) };
    readAll(found, reading, heredocExpansions(reading.script, command));
    readAll(found, reading, heredocScripts(reading.script, current, commands.at(-1)));
    commands.push(current);
  }
  const written = pipelineWritten(reading.script, commands, found.isXpgEcho);
  found.outputs.push(...written.outputs);
  found.written.push(...written.written);
  const uses = reading.script === found.source ? found.uses : undefined;
  const context = { ...flowContext(found, reading), uses };
  found.data.push(...pipelineData(reading.script, commands, context, pipeline.errorPipes));
}

function visitList(found: Found, reading: Reading, list: CommandList): void {
  for (const andOr of list) {
    for (const [index, pipeline] of andOr.pipelines.entries()) {
      // A pipeline after `&&` or `||` may run or not.
      visitPipeline(found, index === 0 ? reading : { ...reading, isConditional: true }, pipeline);
    }
  }
}

/** Parses and visits the tokens of one script; past the depth limit, `span` is unread. */
export function readTokens(
  found: Found,
  reading: Reading,
  tokens: readonly ShellToken[],
  span: Span,
): void {
  if (reading.depth > MAX_SCRIPT_DEPTH) {
    addUnread(found, reading, span, "depth");
    return;
  }
  const hasNestedError = reading.syntax.checkOf(reading.lexed, reading.depth);
  const { body } = parseShell(reading.script.text, tokens, { end: span.end, hasNestedError });
  visitList(found, reading, body);
}

/**
 * Finds the simple commands of a shell text and the parts of it that are not read; `holes` are
 * the spans of the text that another tool fills before the shell reads it, in order, and
 * `reads` tells whether a later shell of the same file system runs a file key, whether a
 * program reads one on its own as config (data-flow.ts), and whether cmd.exe may read the text.
 */
export function findInvocations(
  text: string,
  holes: readonly Span[] = [],
  reads: InvocationReads = {},
): FoundInvocations {
  const { isRunLater, isReadAsConfig, isWindowsShell } = reads;
  const script = sourceScript(text, holes, isWindowsShell);
  const found = emptyFound(setsXpgEcho(text), script, isRunLater, isReadAsConfig);
  seedFlows(found.flow, script, reads.flows ?? []);
  const lexed = lexShell({ text, holes });
  const syntax = new NestedSyntax(text, parseShell);
  const reading = { script, lexed, depth: 0, syntax };
  readTokens(found, reading, lexed.tokens, { start: 0, end: text.length });
  return foundInvocations(found);
}
