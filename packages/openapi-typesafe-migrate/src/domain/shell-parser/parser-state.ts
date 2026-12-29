import { heredocBodies, type PendingHeredoc } from "../shell-lexer/heredoc-lines.js";
import type {
  HeredocBodiesToken,
  LexedWord,
  OperatorToken,
  ShellToken,
  WordPart,
} from "../shell-lexer/word-parts.js";
import type { Span } from "../source/span.js";
import type { WordCheck } from "./nested-syntax.js";
import type { UnreadReason } from "./shell-ast.js";

/**
 * The cursor of the shell parser over the tokens of one lexed text. The bodies of here-documents
 * follow the line of their operators as a token of their own; the cursor gives each body to the
 * redirection that opened it as it passes, so the grammar never sees them.
 */

/** A here-document waiting for its body; the cursor sets `body` when the bodies come. */
export interface HeredocSlot extends PendingHeredoc {
  readonly isQuoted: boolean;
  readonly stripsTabs: boolean;
  body: Span | undefined;
}

export interface ParserState {
  readonly text: string;
  readonly tokens: readonly ShellToken[];
  /** Where the parsed text ends: the end of the text, or of a substitution's body. */
  readonly end: number;
  /** Whether a word holds a nested script with a syntax error (nested-syntax.ts). */
  readonly hasNestedError: WordCheck;
  pos: number;
  /** The tokens before this index are checked words or other tokens. */
  checkedTo: number;
  depth: number;
  pending: HeredocSlot[];
}

/**
 * How deep compound commands nest before the parser stops reading: real scripts nest a few
 * levels, and the stack of a recursive parser must not overflow on generated text.
 */
export const MAX_PARSE_DEPTH = 100;

/** Stops the parse where bash stops reading: at a syntax error or past the depth limit. */
export class ParseStop extends Error {
  readonly reason: UnreadReason;
  /** Where the malformed word starts, when the parse stops at one. */
  readonly malformedAt: number | undefined;

  constructor(reason: UnreadReason, malformedAt?: number) {
    super(`shell parse stopped: ${reason}`);
    this.reason = reason;
    this.malformedAt = malformedAt;
  }
}

export const LINE_BREAK = "\n";

/** The words that are reserved at the start of a command (POSIX 2.4, and bash's `function`). */
const RESERVED: ReadonlySet<string> = new Set([
  "!",
  "{",
  "}",
  "case",
  "coproc",
  "do",
  "done",
  "elif",
  "else",
  "esac",
  "fi",
  "for",
  "function",
  "if",
  "in",
  "select",
  "then",
  "until",
  "while",
]);

/** Where a parse ends and how it checks nested scripts; a test may parse without the check. */
export interface ParseOptions {
  readonly end?: number;
  readonly hasNestedError?: WordCheck;
}

export const newParserState = (
  text: string,
  tokens: readonly ShellToken[],
  options: ParseOptions,
): ParserState => ({
  text,
  tokens,
  end: options.end ?? text.length,
  hasNestedError: options.hasNestedError ?? (() => false),
  pos: 0,
  checkedTo: 0,
  depth: 0,
  pending: [],
});

/** Gives the bodies of a bodies token to the here-documents waiting for them. */
function takeBodies(state: ParserState, token: HeredocBodiesToken): void {
  const { start, end } = token.span;
  const bodies = heredocBodies(state.text, start, end, state.pending);
  state.pending.forEach((slot, index) => {
    slot.body = bodies[index];
  });
  state.pending = [];
}

/** Whether a part of a word opens a quote or an expansion that nothing closes. */
const hasUnclosedPart = (parts: readonly WordPart[]): boolean =>
  parts.some(
    (part) =>
      ("isClosed" in part && !part.isClosed) ||
      (part.kind === "double-quoted" && hasUnclosedPart(part.parts)),
  );

/**
 * Whether bash stops at a word: an opener that nothing closes runs to the end of the text, and a
 * nested script with a syntax error is one of the line that holds it.
 */
const isMalformed = (state: ParserState, word: LexedWord): boolean =>
  hasUnclosedPart(word.parts) || state.hasNestedError(word.parts);

/** The next token of the grammar, past the bodies of here-documents; stops at a malformed word. */
export function peek(state: ParserState): LexedWord | OperatorToken | undefined {
  let token = state.tokens[state.pos];
  while (token?.kind === "heredoc-bodies") {
    takeBodies(state, token);
    state.pos++;
    token = state.tokens[state.pos];
  }
  // Each word is checked once: the cursor only moves forward, and peek is called often.
  if (token?.kind === "word" && state.pos >= state.checkedTo) {
    if (isMalformed(state, token)) {
      throw new ParseStop("syntax", token.span.start);
    }
    state.checkedTo = state.pos + 1;
  }
  return token;
}

/**
 * Takes the next token inside `[[ … ]]`, where a regex may hold what is no list of an assignment
 * (`[[ $line =~ key=(a|b) ]]`), so only its other parts are checked.
 */
export function nextInTest(state: ParserState): LexedWord | OperatorToken | undefined {
  const token = state.tokens[state.pos];
  if (token?.kind === "word") {
    const parts = token.parts.filter((part) => part.kind !== "array-list" || !part.isClosed);
    if (hasUnclosedPart(token.parts) || state.hasNestedError(parts)) {
      throw new ParseStop("syntax", token.span.start);
    }
    state.checkedTo = state.pos + 1;
  }
  return next(state);
}

/** Takes the next token of the grammar. */
export function next(state: ParserState): LexedWord | OperatorToken | undefined {
  const token = peek(state);
  state.pos++;
  return token;
}

/** The text of a word that is one literal part, or undefined. */
export function plainWord(state: ParserState, word: LexedWord): string | undefined {
  const [part, ...rest] = word.parts;
  return part?.kind === "literal" && rest.length === 0
    ? state.text.slice(part.span.start, part.span.end)
    : undefined;
}

/** The reserved word at the cursor, read where a command starts, or undefined. */
export function reservedAt(state: ParserState): string | undefined {
  const token = peek(state);
  const plain = token?.kind === "word" ? plainWord(state, token) : undefined;
  return plain !== undefined && RESERVED.has(plain) ? plain : undefined;
}

/** The operator at the cursor, or undefined. */
export function operatorAt(state: ParserState): string | undefined {
  const token = peek(state);
  return token?.kind === "operator" ? token.operator : undefined;
}

/** Takes the line breaks at the cursor. */
export function skipLineBreaks(state: ParserState): void {
  while (operatorAt(state) === LINE_BREAK) {
    next(state);
  }
}

/** Takes the reserved word `word`, or stops: bash reports the token it finds instead. */
export function expectReserved(state: ParserState, word: string): void {
  if (reservedAt(state) !== word) {
    throw new ParseStop("syntax");
  }
  next(state);
}

/** Takes the operator `operator`, or stops. */
export function expectOperator(state: ParserState, operator: string): void {
  if (operatorAt(state) !== operator) {
    throw new ParseStop("syntax");
  }
  next(state);
}

/** Whether a word holds the list of an array assignment `NAME=(…)`. */
export const hasArrayList = (word: LexedWord): boolean =>
  word.parts.some((part) => part.kind === "array-list");

/**
 * Takes a word that is no assignment, or stops: bash reads `NAME=(…)` only where a simple
 * command takes assignments, so as a name, pattern or target it is a syntax error.
 */
export function expectWord(state: ParserState): LexedWord {
  const token = next(state);
  if (token?.kind !== "word" || hasArrayList(token)) {
    throw new ParseStop("syntax");
  }
  return token;
}

/** Where the token before the cursor ends: the end of the construct just read. */
export function previousEnd(state: ParserState): number {
  return state.tokens[state.pos - 1]?.span.end ?? 0;
}

/** Where the next token starts, or the end of the text. */
export function nextStart(state: ParserState): number {
  return peek(state)?.span.start ?? state.end;
}

/** Runs `parse` one compound level deeper, and stops past the depth limit. */
export function deeper<T>(state: ParserState, parse: () => T): T {
  if (state.depth >= MAX_PARSE_DEPTH) {
    throw new ParseStop("depth");
  }
  state.depth++;
  try {
    return parse();
  } finally {
    state.depth--;
  }
}
