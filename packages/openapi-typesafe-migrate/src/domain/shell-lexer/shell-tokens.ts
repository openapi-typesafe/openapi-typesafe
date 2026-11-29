import type { Span } from "../source/span.js";
import { nestedPart, simpleParameterEnd } from "./nested-parts.js";
import { OPENER, type OpenerKind, type StructureIndex } from "./structure-index.js";
import type { ShellToken, WordPart } from "./word-parts.js";

/**
 * Pass 2 of the shell lexer (ADR-048): the tokens of a span of a scanned text, words as part
 * trees, operators and here-document bodies. Every piece that nests is taken whole from the
 * structure index (structure-scan.ts), so pass 2 reads each character of its span once and
 * never scans ahead. The script of a substitution is read by calling it again on the part's
 * body, once, when a reader needs it.
 */

const BLANKS: ReadonlySet<string> = new Set([" ", "\t", "\r"]);
const BACKSLASH = "\\";
const DOLLAR = "$";
const LINE_BREAK = "\n";
const CONTINUATION = "\\\n";
const CRLF_CONTINUATION = "\\\r\n";
/** Operators, the longer before the shorter that they start with. */
const OPERATORS = [
  ";;&",
  ";;",
  ";&",
  "&&",
  "||",
  "|&",
  "&>>",
  "&>",
  "<<<",
  "<<-",
  "<<",
  ">>",
  "<&",
  ">&",
  "<>",
  ">|",
  ";",
  "&",
  "|",
  "<",
  ">",
  "(",
  ")",
];
const OPERATOR_STARTS: ReadonlySet<string> = new Set(
  OPERATORS.map((operator) => operator.charAt(0)),
);
/** The openers whose piece is a part of the word it is written in. */
const PART_KINDS: ReadonlySet<OpenerKind> = new Set([
  OPENER.SUBST,
  OPENER.ARITH,
  OPENER.PARAM,
  OPENER.BACKQUOTE,
  OPENER.SINGLE_QUOTE,
  OPENER.DOUBLE_QUOTE,
  OPENER.ANSI_C_QUOTE,
  OPENER.ARRAY_LIST,
  OPENER.HOLE,
  OPENER.PROCESS_SUBST,
]);

/** The tokens read so far and the parts of the word being read. */
class TokenList {
  readonly tokens: ShellToken[] = [];
  private parts: WordPart[] = [];

  /** Adds a part to the word; a line continuation inside a word leaves two parts, each in place. */
  addPart(part: WordPart): void {
    this.parts.push(part);
  }

  endWord(): void {
    const first = this.parts[0];
    const last = this.parts.at(-1);
    if (first !== undefined && last !== undefined) {
      const span = { start: first.span.start, end: last.span.end };
      this.tokens.push({ kind: "word", span, parts: this.parts });
      this.parts = [];
    }
  }

  addOperator(operator: string, start: number): void {
    this.endWord();
    const span = { start, end: start + operator.length };
    this.tokens.push({ kind: "operator", span, operator });
  }
}

/** The operator at `pos`, the longest that fits before `limit`. */
function operatorAt(text: string, pos: number, limit: number): string {
  const operator = OPERATORS.find(
    (candidate) => text.startsWith(candidate, pos) && pos + candidate.length <= limit,
  );
  return operator ?? (text[pos] as string);
}

/** Whether the character at `pos` is plain: not part of an opener, an operator or a break. */
function isPlainChar(index: StructureIndex, pos: number): boolean {
  const char = index.text[pos] as string;
  return (
    index.kindAt(pos) === OPENER.NONE &&
    !BLANKS.has(char) &&
    !OPERATOR_STARTS.has(char) &&
    char !== LINE_BREAK &&
    char !== BACKSLASH &&
    char !== DOLLAR
  );
}

/** The end of the run of plain characters from `pos`. */
function literalEnd(index: StructureIndex, pos: number, limit: number): number {
  let end = pos + 1;
  while (end < limit && isPlainChar(index, end)) {
    end++;
  }
  return end;
}

/** A backslash in a word: a line continuation (removed) or an escape part. Its end. */
function backslashAt(index: StructureIndex, pos: number, limit: number, list: TokenList): number {
  const { text } = index;
  if (text.startsWith(CONTINUATION, pos) && pos + CONTINUATION.length <= limit) {
    return pos + CONTINUATION.length;
  }
  if (text.startsWith(CRLF_CONTINUATION, pos) && pos + CRLF_CONTINUATION.length <= limit) {
    return pos + CRLF_CONTINUATION.length;
  }
  const end = Math.min(pos + 2, limit);
  list.addPart({ kind: "escape", span: { start: pos, end } });
  return end;
}

/** A `$` with no opener: a parameter without braces, or a plain `$`. Its end. */
function dollarAt(index: StructureIndex, pos: number, limit: number, list: TokenList): number {
  const end = simpleParameterEnd(index.text, pos, limit);
  if (end === undefined) {
    list.addPart({ kind: "literal", span: { start: pos, end: pos + 1 } });
    return pos + 1;
  }
  list.addPart({
    kind: "param",
    span: { start: pos, end },
    body: { start: pos + 1, end },
    isClosed: true,
  });
  return end;
}

/** One step of pass 2 at `pos`: reads a token or a part and gives where the next starts. */
function step(index: StructureIndex, pos: number, limit: number, list: TokenList): number {
  const kind = index.kindAt(pos);
  const char = index.text[pos] as string;
  if (PART_KINDS.has(kind)) {
    const part = nestedPart(index, pos, limit);
    list.addPart(part);
    return part.span.end;
  }
  // A comment starts only after a blank or an operator, which ended the word before it.
  if (kind === OPENER.COMMENT) {
    return Math.min(index.endAt(pos), limit);
  }
  if (kind === OPENER.HEREDOC_BODIES) {
    list.addOperator(LINE_BREAK, pos);
    const span = { start: pos + 1, end: Math.min(index.endAt(pos), limit) };
    list.tokens.push({ kind: "heredoc-bodies", span, isClosed: index.isClosedAt(pos) });
    return span.end;
  }
  if (BLANKS.has(char)) {
    list.endWord();
    return pos + 1;
  }
  if (char === LINE_BREAK || OPERATOR_STARTS.has(char)) {
    const operator = char === LINE_BREAK ? LINE_BREAK : operatorAt(index.text, pos, limit);
    list.addOperator(operator, pos);
    return pos + operator.length;
  }
  if (char === BACKSLASH) {
    return backslashAt(index, pos, limit, list);
  }
  if (char === DOLLAR) {
    return dollarAt(index, pos, limit, list);
  }
  const end = literalEnd(index, pos, limit);
  list.addPart({ kind: "literal", span: { start: pos, end } });
  return end;
}

/**
 * The tokens of `span` of the text that `index` scanned: the whole scanned text, or the body of
 * a substitution or subshell part read as a script of its own.
 */
export function shellTokens(index: StructureIndex, span: Span): ShellToken[] {
  const list = new TokenList();
  for (let pos = span.start; pos < span.end; ) {
    pos = step(index, pos, span.end, list);
  }
  list.endWord();
  return list.tokens;
}
