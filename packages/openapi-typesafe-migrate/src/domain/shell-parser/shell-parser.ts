import { appendAll } from "../list-append.js";
import type { ShellToken } from "../shell-lexer/word-parts.js";
import { isCompoundStart, isTestStart, parseCoproc, parseTest, skipTime } from "./bash-commands.js";
import {
  type ListParser,
  parseCase,
  parseFor,
  parseGroup,
  parseIf,
  parseLoop,
} from "./compound-parsers.js";
import {
  deeper,
  expectWord,
  LINE_BREAK,
  newParserState,
  next,
  nextStart,
  operatorAt,
  type ParseOptions,
  type ParserState,
  ParseStop,
  peek,
  previousEnd,
  reservedAt,
  skipLineBreaks,
} from "./parser-state.js";
import type {
  AndOrList,
  Command,
  CommandList,
  FunctionDefinition,
  ListedPipeline,
  ShellScript,
  Unread,
} from "./shell-ast.js";
import { parseSimpleCommand } from "./simple-commands.js";

/**
 * The recursive-descent shell parser of ADR-048 over the tokens of the lexer. Bash reads a
 * script one complete command (a line of lists) at a time and runs nothing of a line with a
 * syntax error, nor anything after it; so the parser reads the same way, and the rest of the
 * text from the start of such a line is one `Unread` node, which the policy gives a step.
 */

/** The separator that runs the and-or list before it in the background. */
const BACKGROUND = "&";
const LIST_SEPARATORS: ReadonlySet<string> = new Set([";", BACKGROUND, LINE_BREAK]);
const AND_OR: ReadonlySet<string> = new Set(["&&", "||"]);
const ERROR_PIPE = "|&";
const PIPES: ReadonlySet<string> = new Set(["|", ERROR_PIPE]);
/** The operators that end a list without being part of it: a subshell's `)`, a clause end. */
const LIST_ENDS: ReadonlySet<string> = new Set([")", ";;", ";&", ";;&"]);
/**
 * A function definition `name() body` or `function name [()] body`, the cursor on its name.
 * After `function name`, a `(` that no `)` follows opens a subshell body (`function f ( … )`).
 */
function parseFunction(state: ParserState, start: number, hasKeyword: boolean): FunctionDefinition {
  const name = expectWord(state);
  const isEmptyPair = state.tokens[state.pos]?.kind === "operator" && isParenPair(state);
  if (operatorAt(state) === "(" && (!hasKeyword || isEmptyPair)) {
    next(state);
    if (operatorAt(state) !== ")") {
      throw new ParseStop("syntax");
    }
    next(state);
  }
  skipLineBreaks(state);
  const body = parseCompound(state);
  return { kind: "function", span: { start, end: previousEnd(state) }, name, body };
}

/** Whether the cursor is on `(` and the next token is `)`. */
function isParenPair(state: ParserState): boolean {
  const after = state.tokens[state.pos + 1];
  return operatorAt(state) === "(" && after?.kind === "operator" && after.operator === ")";
}

/** The compound command at the cursor, which bash requires as a function body. */
function parseCompound(state: ParserState): Command {
  if (!isCompoundStart(state)) {
    throw new ParseStop("syntax");
  }
  return parseCommand(state);
}

/** Whether the cursor is on `name (` of a function definition. */
function isFunctionName(state: ParserState): boolean {
  const after = state.tokens[state.pos + 1];
  return peek(state)?.kind === "word" && after?.kind === "operator" && after.operator === "(";
}

/** The command at the cursor. */
function parseCommand(state: ParserState): Command {
  const word = reservedAt(state);
  if (operatorAt(state) === "(" || word === "{") {
    return deeper(state, () => parseGroup(state, parseList));
  }
  if (word === "if") {
    return deeper(state, () => parseIf(state, parseList));
  }
  if (word === "while" || word === "until") {
    return deeper(state, () => parseLoop(state, parseList));
  }
  if (word === "for" || word === "select") {
    return deeper(state, () => parseFor(state, parseList));
  }
  if (word === "case") {
    return deeper(state, () => parseCase(state, parseList));
  }
  return parseOtherCommand(state, word);
}

/** A function definition or a simple command; another reserved word here is a syntax error. */
function parseOtherCommand(state: ParserState, word: string | undefined): Command {
  const start = nextStart(state);
  if (word === "function") {
    next(state);
    return deeper(state, () => parseFunction(state, start, true));
  }
  if (word === "coproc") {
    return deeper(state, () => parseCoproc(state, parseCommand));
  }
  if (word !== undefined) {
    throw new ParseStop("syntax");
  }
  if (isTestStart(state)) {
    return parseTest(state);
  }
  if (isFunctionName(state)) {
    return deeper(state, () => parseFunction(state, start, false));
  }
  return parseSimpleCommand(state);
}

/** Whether the cursor is where a pipeline that holds no command may end. */
const isPipelineEnd = (state: ParserState): boolean =>
  peek(state) === undefined || LIST_SEPARATORS.has(operatorAt(state) ?? "");

/** `[time [-p]] [!] command [| command]...`; a lone `!` or `time` is an empty pipeline. */
function parsePipeline(state: ParserState): ListedPipeline {
  if (skipTime(state) && isPipelineEnd(state)) {
    return { commands: [] };
  }
  const isNegated = reservedAt(state) === "!";
  if (isNegated) {
    next(state);
    if (isPipelineEnd(state)) {
      return { commands: [], isNegated };
    }
  }
  const commands: [Command, ...Command[]] = [parseCommand(state)];
  const errorPipes: boolean[] = [];
  while (PIPES.has(operatorAt(state) ?? "")) {
    errorPipes.push(operatorAt(state) === ERROR_PIPE);
    next(state);
    skipLineBreaks(state);
    commands.push(parseCommand(state));
  }
  return isNegated ? { commands, errorPipes, isNegated } : { commands, errorPipes };
}

/** Pipelines joined by `&&` and `||`. */
function parseAndOr(state: ParserState): AndOrList {
  const pipelines = [parsePipeline(state)];
  while (AND_OR.has(operatorAt(state) ?? "")) {
    next(state);
    skipLineBreaks(state);
    pipelines.push(parsePipeline(state));
  }
  return { pipelines };
}

/** Whether the cursor is where a list ends: the end, an end operator or one of `ends`. */
function isListEnd(state: ParserState, ends: ReadonlySet<string>): boolean {
  const word = reservedAt(state);
  const operator = operatorAt(state);
  return (
    peek(state) === undefined ||
    (operator !== undefined && LIST_ENDS.has(operator)) ||
    (word !== undefined && ends.has(word))
  );
}

/**
 * Takes the separator after an and-or list, or stops on any other token; returns whether it is
 * a `&`, which runs the list in the background.
 */
function takeSeparator(state: ParserState, ends: ReadonlySet<string>): boolean {
  const operator = operatorAt(state);
  if (operator !== undefined && LIST_SEPARATORS.has(operator)) {
    next(state);
    return operator === BACKGROUND;
  }
  if (!isListEnd(state, ends)) {
    throw new ParseStop("syntax");
  }
  return false;
}

/** And-or lists up to the end of the text, an end operator, or one of `ends`. */
const parseList: ListParser = (state, ends) => {
  const list: AndOrList[] = [];
  skipLineBreaks(state);
  while (!isListEnd(state, ends)) {
    const andOr = parseAndOr(state);
    list.push(takeSeparator(state, ends) ? { ...andOr, isBackground: true } : andOr);
    skipLineBreaks(state);
  }
  return list;
};

/** The rest of the text from `start`, which bash does not run. */
const unreadFrom = (state: ParserState, start: number, stop: ParseStop): Unread => ({
  kind: "unread",
  span: { start, end: state.end },
  reason: stop.reason,
  ...(stop.malformedAt === undefined ? {} : { malformedAt: stop.malformedAt }),
});

/**
 * Where the line whose tokens start at `index` starts: at its first token after line breaks
 * and here-document bodies. The raw tokens, not `peek`: a word that nothing closes stops there.
 */
function lineStart(state: ParserState, index: number): number {
  let at = index;
  for (let token = state.tokens[at]; token !== undefined; token = state.tokens[at]) {
    const isBreak =
      token.kind === "heredoc-bodies" ||
      (token.kind === "operator" && token.operator === LINE_BREAK);
    if (!isBreak) {
      return token.span.start;
    }
    at++;
  }
  return state.end;
}

/** The complete commands of one line: lists up to a line break at the top level. */
function parseLine(state: ParserState): AndOrList[] {
  const line: AndOrList[] = [];
  while (peek(state) !== undefined && operatorAt(state) !== LINE_BREAK) {
    const andOr = parseAndOr(state);
    const operator = operatorAt(state);
    line.push(operator === BACKGROUND ? { ...andOr, isBackground: true } : andOr);
    if (operator === ";" || operator === BACKGROUND) {
      next(state);
    } else if (peek(state) !== undefined && operator !== LINE_BREAK) {
      throw new ParseStop("syntax");
    }
  }
  return line;
}

/** Parses the tokens of a lexed text, or of a part of it that ends at `options.end`. */
export function parseShell(
  text: string,
  tokens: readonly ShellToken[],
  options: ParseOptions = {},
): ShellScript {
  const state = newParserState(text, tokens, options);
  const body: AndOrList[] = [];
  let isDone = false;
  while (!isDone) {
    const line = state.pos;
    try {
      skipLineBreaks(state);
      appendAll(body, parseLine(state));
      isDone = peek(state) === undefined;
    } catch (error) {
      if (!(error instanceof ParseStop)) {
        throw error;
      }
      body.push({ pipelines: [{ commands: [unreadFrom(state, lineStart(state, line), error)] }] });
      isDone = true;
    }
  }
  return { body: body satisfies CommandList };
}
