import { type LexedScript, lexShell, nestedTokens } from "../shell-lexer/shell-lexer.js";
import type { LexedWord, ShellToken } from "../shell-lexer/word-parts.js";
import { NestedSyntax } from "../shell-parser/nested-syntax.js";
import type {
  Command,
  CommandList,
  Pipeline,
  Redirect,
  SimpleCommand,
  UnreadReason,
} from "../shell-parser/shell-ast.js";
import { parseShell } from "../shell-parser/shell-parser.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { sourceSpan } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { heredocExpansions, heredocScripts, type PipedCommand } from "./heredoc-script-texts.js";
import { expansionScripts, type NestedScript, nestedScripts } from "./nested-scripts.js";
import {
  bridgedWord,
  derivedScript,
  type ExpandedText,
  holesWithin,
  placeOf,
  type ScriptSpan,
  type ScriptText,
  sourceScript,
} from "./script-text.js";
import { type CommandOutput, filledTexts, pipelineTexts } from "./written-texts.js";

export type { ScriptSpan } from "./script-text.js";

/**
 * The InvocationFinder of ADR-048: one visitor over the shell AST that finds every simple command
 * of a text, those of the scripts inside its words and here-documents too, in the order of the
 * text. A part that is not read (a syntax error, or past the depth limit) is listed as unread,
 * so the policy can give it a step.
 */

/** A simple command: its lexed words, the same words for the role tables, and their text. */
export interface Invocation {
  readonly script: ScriptText;
  readonly lexed: readonly LexedWord[];
  readonly words: ShellCommand;
}

/** Text the shell does not run, or that the tool does not read. */
export interface UnreadText extends ScriptSpan {
  readonly text: string;
  readonly reason: UnreadReason;
}

export interface FoundInvocations {
  readonly invocations: readonly Invocation[];
  readonly unread: readonly UnreadText[];
  /**
   * The expansions that fill the text of a script inside a word (eval, `sh -c`, a here-document
   * that a shell runs), in the script around it: their value is code that the tool cannot
   * read, so the policy decides the words that their own text holds.
   */
  readonly filled: readonly ScriptSpan[];
}

/**
 * How deep scripts inside words are read (`$($($(…)))`, `sh -c "sh -c '…'"`). Each level is
 * lexed once, but text nested deeper than real scripts nest is not read: it gets a step.
 */
export const MAX_SCRIPT_DEPTH = 16;

export interface Reading {
  readonly script: ScriptText;
  readonly lexed: LexedScript;
  readonly depth: number;
  /** The syntax check of the nested scripts of `script.text`, shared by all its readings. */
  readonly syntax: NestedSyntax;
}

/** What a reading finds so far; the readers of unread text add to it too. */
export interface Found {
  readonly invocations: Invocation[];
  readonly unread: UnreadText[];
  readonly filled: ScriptSpan[];
  /** The here-documents that commands write, for the expansions that fill scripts. */
  readonly outputs: CommandOutput[];
}

/** What a reading found, with the texts that fill scripts as the shell writes them. */
export const foundInvocations = (found: Found): FoundInvocations => ({
  invocations: found.invocations,
  unread: found.unread,
  filled: filledTexts(found.filled, found.outputs),
});

function addUnread(found: Found, reading: Reading, span: Span, reason: UnreadReason): void {
  const text = reading.script.text.slice(span.start, span.end);
  const { script } = reading;
  found.unread.push({ script, local: span, span: placeOf(script, span), text, reason });
}

/** The holes of a derived text, at their place in the script it is derived from. */
function addFilled(found: Found, reading: Reading, expanded: ExpandedText): void {
  for (const hole of expanded.holes) {
    const local = sourceSpan(expanded.derived.map, hole);
    if (local !== undefined) {
      found.filled.push({ script: reading.script, local, span: placeOf(reading.script, local) });
    }
  }
}

/** Reads a script inside a word or here-document, one level deeper. */
function readNested(found: Found, reading: Reading, nested: NestedScript): void {
  const depth = reading.depth + 1;
  if (nested.kind === "part") {
    const lexed = nested.lexed ?? reading.lexed;
    const tokens = nestedTokens(lexed, nested.part);
    readTokens(found, { ...reading, lexed, depth }, tokens, nested.part.body);
  } else if (nested.kind === "span" || nested.kind === "words") {
    const { span } = nested;
    const holes = holesWithin(reading.script, span);
    const lexed = lexShell({ text: reading.script.text, span, holes });
    const deeper = { ...reading, lexed, depth };
    if (nested.kind === "span") {
      readTokens(found, deeper, lexed.tokens, span);
    } else {
      readWords(found, deeper, lexed.tokens, span);
    }
  } else {
    addFilled(found, reading, nested.expanded);
    const script = derivedScript(reading.script, nested.expanded, nested.isNamedInPlace);
    const lexed = lexShell({ text: script.text, holes: script.holes });
    const syntax = new NestedSyntax(script.text, parseShell);
    readTokens(found, { script, lexed, depth, syntax }, lexed.tokens, {
      start: 0,
      end: script.text.length,
    });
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
    found.invocations.push({ script: reading.script, lexed: command.words, words });
  }
  const scripts = [
    ...nestedScripts(reading.script, command.words, words),
    ...redirectScripts(reading, command.redirects),
  ];
  for (const nested of scripts) {
    readNested(found, reading, nested);
  }
  return words;
}

/** A command with lists inside it. */
type CompoundCommand = Exclude<
  Command,
  { readonly kind: "simple" | "unread" | "function" | "coproc" }
>;

/** The scripts in words that a compound command expands: `for` items, `case` words. */
function compoundWords(command: CompoundCommand): readonly LexedWord[] {
  if (command.kind === "for") {
    // `for ((…))` has its arithmetic where a `for` has its name.
    return [command.name, ...command.items];
  }
  return command.kind === "case"
    ? [command.subject, ...command.clauses.flatMap((clause) => clause.patterns)]
    : [];
}

/** The lists inside a compound command. */
function compoundLists(command: CompoundCommand): CommandList[] {
  switch (command.kind) {
    case "subshell":
    case "group":
      return [command.body];
    case "if":
      return [
        ...command.branches.flatMap((branch) => [branch.condition, branch.body]),
        ...(command.otherwise === undefined ? [] : [command.otherwise]),
      ];
    case "loop":
      return [command.condition, command.body];
    case "for":
      return [command.body];
    case "case":
      return command.clauses.map((clause) => clause.body);
  }
}

/** Visits a command; gives the words of a simple command for the pipe after it. */
function visitCommand(found: Found, reading: Reading, command: Command): ShellCommand | undefined {
  if (command.kind === "simple") {
    return visitSimple(found, reading, command);
  }
  if (command.kind === "unread") {
    addUnread(found, reading, command.span, command.reason);
    return undefined;
  }
  if (command.kind === "function" || command.kind === "coproc") {
    visitCommand(found, reading, command.body);
    return undefined;
  }
  // In the order of the text: the words a compound command expands, its lists, its redirections.
  for (const word of compoundWords(command)) {
    readAll(found, reading, expansionScripts(reading.script, word.parts));
  }
  for (const list of compoundLists(command)) {
    visitList(found, reading, list);
  }
  readAll(found, reading, redirectScripts(reading, command.redirects));
  return undefined;
}

/** Visits the commands of a pipeline, and the here-documents they run as scripts. */
function visitPipeline(found: Found, reading: Reading, pipeline: Pipeline): void {
  const commands: PipedCommand[] = [];
  for (const command of pipeline.commands) {
    const current = { command, words: visitCommand(found, reading, command) };
    readAll(found, reading, heredocExpansions(reading.script, command));
    readAll(found, reading, heredocScripts(reading.script, current, commands.at(-1)));
    commands.push(current);
  }
  const written = pipelineTexts(reading.script, commands);
  found.outputs.push(...written.outputs);
  found.filled.push(...written.piped);
}

function visitList(found: Found, reading: Reading, list: CommandList): void {
  for (const andOr of list) {
    for (const pipeline of andOr.pipelines) {
      visitPipeline(found, reading, pipeline);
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

/** Finds the simple commands of a shell text and the parts of it that are not read. */
export function findInvocations(text: string): FoundInvocations {
  const found: Found = { invocations: [], unread: [], filled: [], outputs: [] };
  const script = sourceScript(text);
  const lexed = lexShell({ text });
  const syntax = new NestedSyntax(text, parseShell);
  const reading = { script, lexed, depth: 0, syntax };
  readTokens(found, reading, lexed.tokens, { start: 0, end: text.length });
  return foundInvocations(found);
}
