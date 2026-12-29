import type { LexedWord } from "../shell-lexer/word-parts.js";
import {
  next,
  nextInTest,
  nextStart,
  operatorAt,
  type ParserState,
  ParseStop,
  peek,
  plainWord,
  previousEnd,
  reservedAt,
} from "./parser-state.js";
import type { Command, CoprocCommand, SimpleCommand } from "./shell-ast.js";
import { parseRedirects, parseSimpleCommand } from "./simple-commands.js";

/**
 * The commands that bash adds to POSIX: `time` before a pipeline and `coproc`, which run commands
 * in them, and the test `[[ … ]]`, which runs none but those of its substitutions (bash 5.3
 * manual, "Pipelines", "Coprocesses" and "Conditional Constructs"). `select` is read as `for`.
 */

const TEST_START = "[[";
const TEST_END = "]]";
/** How each parenthesis changes the depth, in the expression as in a regex. */
const DEPTH_CHANGES: ReadonlyMap<string, number> = new Map([
  ["(", 1],
  [")", -1],
]);
/** The operators that end a command also inside `[[ … ]]`: a syntax error there. */
const TEST_STOPS: ReadonlySet<string> = new Set([";", "&", ";;", ";&", ";;&"]);

const TIME = "time";
const TIME_POSIX_FORMAT = "-p";
const COMPOUND_STARTS: ReadonlySet<string> = new Set([
  "{",
  "if",
  "while",
  "until",
  "for",
  "select",
  "case",
]);

/** Whether the cursor is on a compound command: a reserved word that opens one, or `(`. */
export function isCompoundStart(state: ParserState): boolean {
  const word = reservedAt(state);
  return operatorAt(state) === "(" || (word !== undefined && COMPOUND_STARTS.has(word));
}

/** The plain word at the cursor, or undefined. */
function plainAt(state: ParserState): string | undefined {
  const token = peek(state);
  return token?.kind === "word" ? plainWord(state, token) : undefined;
}

/** Whether the cursor is on the `[[` of a test. */
export const isTestStart = (state: ParserState): boolean => plainAt(state) === TEST_START;

/**
 * `[[ expression ]]`, the cursor on `[[`: one command with the words of its expression. Its `(`,
 * `|`, `<`, `>`, `&&` and `||` are operators of the test or parts of a regex, and start no command.
 */
export function parseTest(state: ParserState): SimpleCommand {
  const start = nextStart(state);
  const words: LexedWord[] = [];
  let depth = 0;
  let isEnd = false;
  while (!isEnd) {
    const token = nextInTest(state);
    if (token?.kind === "word") {
      words.push(token);
      isEnd = plainWord(state, token) === TEST_END;
    }
    depth += token?.kind === "operator" ? (DEPTH_CHANGES.get(token.operator) ?? 0) : 0;
    const isStop =
      token === undefined || (token.kind === "operator" && TEST_STOPS.has(token.operator));
    if (isStop || depth < 0 || (isEnd && depth > 0)) {
      throw new ParseStop("syntax");
    }
  }
  const span = { start, end: previousEnd(state) };
  return { kind: "simple", span, words, redirects: parseRedirects(state) };
}

/**
 * Takes `time` and its `-p` where a pipeline starts, and tells whether it was there. bash knows
 * `time` only there, so elsewhere it is the program of that name.
 */
export function skipTime(state: ParserState): boolean {
  if (plainAt(state) !== TIME) {
    return false;
  }
  next(state);
  if (plainAt(state) === TIME_POSIX_FORMAT) {
    next(state);
  }
  return true;
}

/** Whether the token after the cursor opens a compound command (`coproc NAME { …; }`). */
function isNameBeforeCompound(state: ParserState): boolean {
  const name = state.tokens[state.pos];
  const after = state.tokens[state.pos + 1];
  if (name?.kind !== "word" || after === undefined) {
    return false;
  }
  if (after.kind === "operator") {
    return after.operator === "(";
  }
  const word = after.kind === "word" ? plainWord(state, after) : undefined;
  return word !== undefined && COMPOUND_STARTS.has(word);
}

/**
 * `coproc [name] command`, the cursor on `coproc`: a name stands only before a compound command,
 * so `coproc npx a` runs `npx a` and `coproc gen { …; }` names the coprocess `gen`.
 */
export function parseCoproc(
  state: ParserState,
  parseCommand: (state: ParserState) => Command,
): CoprocCommand {
  const start = nextStart(state);
  next(state);
  const name = isNameBeforeCompound(state) ? peek(state) : undefined;
  if (name !== undefined) {
    next(state);
  }
  const body = isCompoundStart(state) ? parseCommand(state) : parseSimpleCommand(state);
  const span = { start, end: previousEnd(state) };
  return { kind: "coproc", span, name: name?.kind === "word" ? name : undefined, body };
}
