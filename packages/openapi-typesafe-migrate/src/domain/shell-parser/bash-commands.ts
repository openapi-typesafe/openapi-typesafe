import {
  next,
  nextStart,
  operatorAt,
  type ParserState,
  peek,
  plainWord,
  previousEnd,
  reservedAt,
} from "./parser-state.js";
import type { Command, CoprocCommand } from "./shell-ast.js";
import { parseSimpleCommand } from "./simple-commands.js";

/**
 * The commands that bash adds to POSIX and that run commands in them: `time` before a pipeline
 * and `coproc` (bash 5.3 manual, "Pipelines" and "Coprocesses"). `select` is read as `for`.
 */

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
