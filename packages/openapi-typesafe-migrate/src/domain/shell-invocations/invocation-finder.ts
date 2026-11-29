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
import type { Span } from "../source/span.js";
import { heredocScripts, type PipedCommand } from "./heredoc-script-texts.js";
import { expansionScripts, type NestedScript, nestedScripts } from "./nested-scripts.js";
import {
  bridgedWord,
  derivedScript,
  placeOf,
  type ScriptText,
  sourceScript,
} from "./script-text.js";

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

/** Text the shell does not run, or that the tool does not read, placed in the Source. */
export interface UnreadText {
  readonly span: Span;
  readonly text: string;
  readonly reason: UnreadReason;
}

export interface FoundInvocations {
  readonly invocations: readonly Invocation[];
  readonly unread: readonly UnreadText[];
}

/**
 * How deep scripts inside words are read (`$($($(…)))`, `sh -c "sh -c '…'"`). Each level is
 * lexed once, but text nested deeper than real scripts nest is not read: it gets a step.
 */
export const MAX_SCRIPT_DEPTH = 16;

interface Reading {
  readonly script: ScriptText;
  readonly lexed: LexedScript;
  readonly depth: number;
  /** The syntax check of the nested scripts of `script.text`, shared by all its readings. */
  readonly syntax: NestedSyntax;
}

interface Found {
  readonly invocations: Invocation[];
  readonly unread: UnreadText[];
}

function addUnread(found: Found, reading: Reading, span: Span, reason: UnreadReason): void {
  const text = reading.script.text.slice(span.start, span.end);
  found.unread.push({ span: placeOf(reading.script, span), text, reason });
}

/** Reads a script inside a word or here-document, one level deeper. */
function readNested(found: Found, reading: Reading, nested: NestedScript): void {
  const depth = reading.depth + 1;
  if (nested.kind === "part") {
    const tokens = nestedTokens(reading.lexed, nested.part);
    readTokens(found, { ...reading, depth }, tokens, nested.part.body);
  } else if (nested.kind === "span") {
    const lexed = lexShell({ text: reading.script.text, span: nested.span });
    readTokens(found, { ...reading, lexed, depth }, lexed.tokens, nested.span);
  } else {
    const script = derivedScript(reading.script, nested.derived, nested.isNamedInPlace);
    const lexed = lexShell({ text: script.text });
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
type CompoundCommand = Exclude<Command, { readonly kind: "simple" | "unread" | "function" }>;

/** The scripts in words that a compound command expands: `for` items, `case` words. */
function compoundWords(command: CompoundCommand): readonly LexedWord[] {
  if (command.kind === "for") {
    return command.items;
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
  if (command.kind === "function") {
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
  let previous: PipedCommand | undefined;
  for (const command of pipeline.commands) {
    const current = { command, words: visitCommand(found, reading, command) };
    for (const nested of heredocScripts(reading.script.text, current, previous)) {
      readNested(found, reading, nested);
    }
    previous = current;
  }
}

function visitList(found: Found, reading: Reading, list: CommandList): void {
  for (const andOr of list) {
    for (const pipeline of andOr.pipelines) {
      visitPipeline(found, reading, pipeline);
    }
  }
}

/** Parses and visits the tokens of one script; past the depth limit, `span` is unread. */
function readTokens(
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
  const found: Found = { invocations: [], unread: [] };
  const script = sourceScript(text);
  const lexed = lexShell({ text });
  const syntax = new NestedSyntax(text, parseShell);
  const reading = { script, lexed, depth: 0, syntax };
  readTokens(found, reading, lexed.tokens, { start: 0, end: text.length });
  return found;
}
