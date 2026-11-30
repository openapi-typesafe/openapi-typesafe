import type { LexedWord } from "../shell-lexer/word-parts.js";
import {
  expectOperator,
  expectReserved,
  expectWord,
  LINE_BREAK,
  next,
  nextStart,
  operatorAt,
  type ParserState,
  ParseStop,
  peek,
  previousEnd,
  reservedAt,
  skipLineBreaks,
} from "./parser-state.js";
import type {
  CaseClause,
  CaseCommand,
  CommandList,
  ForCommand,
  GroupCommand,
  IfCommand,
  LoopCommand,
} from "./shell-ast.js";
import { parseRedirects } from "./simple-commands.js";

/**
 * The compound commands of POSIX 2.9.4. Each takes the list parser of shell-parser.ts, which
 * reads the lists inside them up to one of the reserved words that may end them.
 */

/** Reads a list up to one of `ends` (reserved words), `)` or a case clause end. */
export type ListParser = (state: ParserState, ends: ReadonlySet<string>) => CommandList;

const CASE_ENDS: ReadonlySet<string> = new Set([";;", ";&", ";;&"]);
const SEPARATORS: ReadonlySet<string> = new Set([";", LINE_BREAK]);
const ends = (...words: string[]): ReadonlySet<string> => new Set(words);

/** A list that bash requires to hold a command (`if ; then` is a syntax error). */
function nonEmptyList(state: ParserState, parse: ListParser, until: ReadonlySet<string>) {
  const list = parse(state, until);
  if (list.length === 0) {
    throw new ParseStop("syntax");
  }
  return list;
}

/** `{ list; }` or `( list )`, the cursor on `{` or `(`. */
export function parseGroup(state: ParserState, parse: ListParser): GroupCommand {
  const start = nextStart(state);
  const isSubshell = operatorAt(state) === "(";
  next(state);
  const body = nonEmptyList(state, parse, isSubshell ? ends() : ends("}"));
  if (isSubshell) {
    expectOperator(state, ")");
  } else {
    expectReserved(state, "}");
  }
  const span = { start, end: previousEnd(state) };
  return { kind: isSubshell ? "subshell" : "group", span, body, redirects: parseRedirects(state) };
}

/** `if … fi`, the cursor on `if`. */
export function parseIf(state: ParserState, parse: ListParser): IfCommand {
  const start = nextStart(state);
  const branches: IfCommand["branches"][number][] = [];
  let word = reservedAt(state);
  while (word === "if" || word === "elif") {
    next(state);
    const condition = nonEmptyList(state, parse, ends("then"));
    expectReserved(state, "then");
    branches.push({ condition, body: nonEmptyList(state, parse, ends("elif", "else", "fi")) });
    word = reservedAt(state);
  }
  let otherwise: CommandList | undefined;
  if (word === "else") {
    next(state);
    otherwise = nonEmptyList(state, parse, ends("fi"));
  }
  expectReserved(state, "fi");
  const span = { start, end: previousEnd(state) };
  return { kind: "if", span, branches, otherwise, redirects: parseRedirects(state) };
}

/** `do list; done`. */
function doGroup(state: ParserState, parse: ListParser): CommandList {
  expectReserved(state, "do");
  const body = nonEmptyList(state, parse, ends("done"));
  expectReserved(state, "done");
  return body;
}

/** `while … done` or `until … done`, the cursor on the first word. */
export function parseLoop(state: ParserState, parse: ListParser): LoopCommand {
  const start = nextStart(state);
  next(state);
  const condition = nonEmptyList(state, parse, ends("do"));
  const body = doGroup(state, parse);
  const span = { start, end: previousEnd(state) };
  return { kind: "loop", span, condition, body, redirects: parseRedirects(state) };
}

/** The words after `in` of a `for`, up to the separator before `do`. */
function forItems(state: ParserState): LexedWord[] {
  const items: LexedWord[] = [];
  for (let token = peek(state); token?.kind === "word"; token = peek(state)) {
    items.push(expectWord(state));
  }
  return items;
}

/** Takes the `;` or line break before `do` or `in`, and the line breaks after it. */
function skipSeparator(state: ParserState): void {
  if (SEPARATORS.has(operatorAt(state) ?? "")) {
    next(state);
  }
  skipLineBreaks(state);
}

/** `for name [in words]; do … done`, or `select`, the cursor on the keyword. */
export function parseFor(state: ParserState, parse: ListParser): ForCommand {
  const start = nextStart(state);
  const keyword = reservedAt(state) === "select" ? "select" : "for";
  next(state);
  const name = expectWord(state);
  skipSeparator(state);
  let items: LexedWord[] = [];
  if (reservedAt(state) === "in") {
    next(state);
    items = forItems(state);
    skipSeparator(state);
  }
  const body = doGroup(state, parse);
  const span = { start, end: previousEnd(state) };
  return { kind: "for", keyword, span, name, items, body, redirects: parseRedirects(state) };
}

/** The patterns of a case clause and its `)`, the cursor on its first pattern or `(`. */
function casePatterns(state: ParserState): LexedWord[] {
  if (operatorAt(state) === "(") {
    next(state);
  }
  const patterns = [expectWord(state)];
  while (operatorAt(state) === "|") {
    next(state);
    patterns.push(expectWord(state));
  }
  expectOperator(state, ")");
  return patterns;
}

/** The clauses of a case up to `esac`. */
function caseClauses(state: ParserState, parse: ListParser): CaseClause[] {
  const clauses: CaseClause[] = [];
  skipLineBreaks(state);
  while (reservedAt(state) !== "esac") {
    const patterns = casePatterns(state);
    clauses.push({ patterns, body: parse(state, ends("esac")) });
    if (!CASE_ENDS.has(operatorAt(state) ?? "")) {
      break;
    }
    next(state);
    skipLineBreaks(state);
  }
  return clauses;
}

/** `case word in … esac`, the cursor on `case`. */
export function parseCase(state: ParserState, parse: ListParser): CaseCommand {
  const start = nextStart(state);
  next(state);
  const subject = expectWord(state);
  skipLineBreaks(state);
  expectReserved(state, "in");
  const clauses = caseClauses(state, parse);
  expectReserved(state, "esac");
  const span = { start, end: previousEnd(state) };
  return { kind: "case", span, subject, clauses, redirects: parseRedirects(state) };
}
