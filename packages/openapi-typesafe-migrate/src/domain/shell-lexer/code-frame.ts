import { afterWord, endClause, endsPattern, opensPattern } from "./case-clauses.js";
import { bodiesEnd } from "./heredoc-lines.js";
import {
  type CodeFrame,
  closeFrame,
  codeFrame,
  fits,
  openExpansion,
  openFrame,
  type Scanner,
} from "./scanner.js";
import {
  BACKSLASH,
  continuationWidth,
  DOLLAR,
  DOUBLE_QUOTE,
  delimiterOf,
  isBlankAt,
  isNameChar,
  isNameStart,
  LINE_BREAK,
  PAREN_CLOSE,
  PAREN_OPEN,
  SINGLE_QUOTE,
  withoutContinuations,
} from "./shell-syntax.js";
import { OPENER } from "./structure-index.js";

/**
 * The steps of the structure scan where commands are read (POSIX 2.3, 2.4, 2.9): words, the
 * operators between them, comments, here-documents, subshells, array lists and `case` patterns.
 * The scan tracks just enough of the words to know a reserved word, an array head and a
 * here-document delimiter.
 */

const COMMENT = "#";
const SEMICOLON = ";";
const AMPERSAND = "&";
const HEREDOC = "<<";
const HERE_STRING = "<<<";
const STRIP_TABS = "-";
const LIST_OPERATORS: ReadonlySet<string> = new Set([SEMICOLON, AMPERSAND, "|"]);
const REDIRECTIONS: ReadonlySet<string> = new Set(["<", ">"]);
const ARITH_COMMAND_WIDTH = 2;
/** Reserved words after which a command name stands (POSIX 2.4). */
const FOR = "for";
const COMMAND_PREFIXES: ReadonlySet<string> = new Set([
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "!",
  "{",
  "time",
]);

/** Marks that a command may start next, which never happens inside an array list. */
function startCommand(frame: CodeFrame): void {
  frame.isCommandStart = !frame.isWordList;
}

/** Starts or extends the word at `pos`; `isPlainChar` says whether this character is plain. */
export function extendWord(frame: CodeFrame, pos: number, isPlainChar: boolean): void {
  if (frame.wordStart === -1) {
    frame.wordStart = pos;
    frame.isPlain = isPlainChar;
  } else {
    frame.isPlain &&= isPlainChar;
  }
}

/** Ends the word being read: a here-document delimiter, a reserved word, or a word. */
export function endWord(scanner: Scanner, frame: CodeFrame): void {
  const { wordStart } = frame;
  if (wordStart === -1) {
    return;
  }
  const { text, pos } = scanner;
  if (frame.delimiter !== undefined) {
    const delimiter = delimiterOf(text.slice(wordStart, pos));
    frame.pending.push({ delimiter, isTabStripped: frame.delimiter.isTabStripped });
    frame.delimiter = undefined;
  } else {
    // A line continuation inside a reserved word joins it (`ca\` LF `se`), as in any word.
    const plain = frame.isPlain ? withoutContinuations(text.slice(wordStart, pos)) : undefined;
    afterWord(frame.cases, plain, frame.isCommandStart);
    frame.isAfterFor = plain === FOR && frame.isCommandStart;
    const isPrefix = plain !== undefined && COMMAND_PREFIXES.has(plain);
    frame.isCommandStart = isPrefix && !frame.isWordList;
  }
  frame.wordStart = -1;
  frame.isPlain = true;
}

/** Whether the text from `start` to `end` is `NAME=` or `NAME+=`, the head of an array. */
function isArrayHead(text: string, start: number, end: number): boolean {
  if (text[end - 1] !== "=" || !isNameStart(text[start] ?? "")) {
    return false;
  }
  const nameEnd = text[end - 2] === "+" ? end - 2 : end - 1;
  for (let index = start + 1; index < nameEnd; index++) {
    if (!isNameChar(text[index] as string)) {
      return false;
    }
  }
  return true;
}

/** A backslash: a line continuation, which the shell removes, or an escape in a word. */
function escapeStep(scanner: Scanner, frame: CodeFrame): void {
  const { text, pos } = scanner;
  const continuation = continuationWidth(text, pos);
  if (continuation > 0 && fits(scanner, pos, continuation)) {
    scanner.pos += continuation;
  } else {
    extendWord(frame, pos, false);
    scanner.pos = Math.min(pos + 2, scanner.stop);
  }
}

/** A line break: it ends the word, and the bodies of the line's here-documents follow it. */
function lineBreakStep(scanner: Scanner, frame: CodeFrame): void {
  endWord(scanner, frame);
  frame.delimiter = undefined;
  startCommand(frame);
  const { pos } = scanner;
  if (frame.pending.length === 0) {
    scanner.pos++;
    return;
  }
  const bodies = bodiesEnd(scanner.text, pos + 1, scanner.end, frame.pending);
  scanner.index.record(pos, OPENER.HEREDOC_BODIES);
  if (bodies.isClosed) {
    scanner.index.close(pos, bodies.end);
  }
  frame.pending.length = 0;
  scanner.pos = bodies.end;
}

/**
 * Whether a `((` at the scan's place starts an arithmetic command (`(( x <<= 2 ))`) or the
 * head of an arithmetic for loop (`for ((i=0; i<<2; i++))`).
 */
const isArithmeticCommand = (scanner: Scanner, frame: CodeFrame): boolean =>
  frame.wordStart === -1 &&
  (frame.isCommandStart || frame.isAfterFor) &&
  scanner.text[scanner.pos + 1] === PAREN_OPEN &&
  fits(scanner, scanner.pos, ARITH_COMMAND_WIDTH);

/** A `(`: a pattern list's opener, an arithmetic command, an array list, or a subshell. */
function openParenStep(scanner: Scanner, frame: CodeFrame): void {
  const { text, pos } = scanner;
  if (isArithmeticCommand(scanner, frame)) {
    const arithmetic = { type: "arith" as const, opener: pos, depth: 0 };
    openFrame(scanner, arithmetic, OPENER.ARITH, ARITH_COMMAND_WIDTH);
  } else if (frame.wordStart === -1 && opensPattern(frame.cases)) {
    scanner.pos++;
  } else if (frame.wordStart !== -1 && frame.isPlain && isArrayHead(text, frame.wordStart, pos)) {
    openFrame(scanner, codeFrame(pos, true, true), OPENER.ARRAY_LIST, 1);
  } else {
    endWord(scanner, frame);
    openFrame(scanner, codeFrame(pos, true), OPENER.SUBSHELL, 1);
  }
}

/** A `)`: the end of a pattern list, or the close of this frame. */
function closeParenStep(scanner: Scanner, frame: CodeFrame): void {
  endWord(scanner, frame);
  if (endsPattern(frame.cases)) {
    startCommand(frame);
    scanner.pos++;
  } else if (frame.isClosedByParen) {
    closeFrame(scanner, 1);
    // The body of a function follows its `()` (`f() case …`), so a command may start there.
    const outer = scanner.stack.at(-1);
    if (outer?.type === "code" && scanner.index.kindAt(frame.opener) === OPENER.SUBSHELL) {
      startCommand(outer);
    }
  } else {
    scanner.pos++;
  }
}

/**
 * `;`, `&`, `|`, and `;;`, `;&`, `;;&`, which end a clause of a `case`. The `&` of `;;&` is read
 * next as a list operator, which changes nothing more.
 */
function listOperatorStep(scanner: Scanner, frame: CodeFrame): void {
  endWord(scanner, frame);
  const { text, pos } = scanner;
  startCommand(frame);
  const next = text[pos + 1];
  const isClauseEnd = next === SEMICOLON || next === AMPERSAND;
  if (text[pos] === SEMICOLON && isClauseEnd && fits(scanner, pos, 2)) {
    endClause(frame.cases);
    scanner.pos += 2;
  } else {
    scanner.pos++;
  }
}

/** `<`, `>`: a process substitution, a here-document or here-string, or a redirection. */
function redirectionStep(scanner: Scanner, frame: CodeFrame): void {
  const { text, pos } = scanner;
  if (text[pos + 1] === PAREN_OPEN && fits(scanner, pos, 2)) {
    extendWord(frame, pos, false);
    openFrame(scanner, codeFrame(pos, true), OPENER.PROCESS_SUBST, 2);
    return;
  }
  endWord(scanner, frame);
  if (text.startsWith(HERE_STRING, pos) && fits(scanner, pos, HERE_STRING.length)) {
    scanner.pos += HERE_STRING.length;
  } else if (text.startsWith(HEREDOC, pos) && fits(scanner, pos, HEREDOC.length)) {
    const isTabStripped =
      text[pos + HEREDOC.length] === STRIP_TABS && fits(scanner, pos, HEREDOC.length + 1);
    frame.delimiter = { isTabStripped };
    scanner.pos += HEREDOC.length + (isTabStripped ? 1 : 0);
  } else {
    scanner.pos++;
  }
}

/** A character of a word: a quote, an expansion, or a plain character. */
function wordStep(scanner: Scanner, frame: CodeFrame): void {
  const { text, pos } = scanner;
  const char = text[pos] as string;
  const next = text[pos + 1];
  const isQuote = char === SINGLE_QUOTE || char === DOUBLE_QUOTE;
  extendWord(frame, pos, !isQuote && char !== DOLLAR && char !== "`");
  if (char === SINGLE_QUOTE) {
    openFrame(scanner, { type: "single", opener: pos }, OPENER.SINGLE_QUOTE, 1);
  } else if (char === DOUBLE_QUOTE) {
    openFrame(scanner, { type: "double", opener: pos }, OPENER.DOUBLE_QUOTE, 1);
  } else if (char === DOLLAR && next === SINGLE_QUOTE && fits(scanner, pos, 2)) {
    openFrame(scanner, { type: "ansi", opener: pos }, OPENER.ANSI_C_QUOTE, 2);
  } else if (char === DOLLAR && next === DOUBLE_QUOTE && fits(scanner, pos, 2)) {
    openFrame(scanner, { type: "double", opener: pos }, OPENER.DOUBLE_QUOTE, 2);
  } else if (!openExpansion(scanner)) {
    scanner.pos++;
  }
}

/** One step where commands are read. */
export function codeStep(scanner: Scanner, frame: CodeFrame): void {
  const char = scanner.text[scanner.pos] as string;
  if (isBlankAt(scanner.text, scanner.pos)) {
    endWord(scanner, frame);
    scanner.pos++;
  } else if (char === BACKSLASH) {
    escapeStep(scanner, frame);
  } else if (char === LINE_BREAK) {
    lineBreakStep(scanner, frame);
  } else if (char === COMMENT && frame.wordStart === -1) {
    openFrame(scanner, { type: "comment", opener: scanner.pos }, OPENER.COMMENT, 1);
  } else if (char === PAREN_OPEN) {
    openParenStep(scanner, frame);
  } else if (char === PAREN_CLOSE) {
    closeParenStep(scanner, frame);
  } else if (LIST_OPERATORS.has(char)) {
    listOperatorStep(scanner, frame);
  } else if (REDIRECTIONS.has(char)) {
    redirectionStep(scanner, frame);
  } else {
    wordStep(scanner, frame);
  }
}
