import {
  type ArithFrame,
  closeFrame,
  codeFrame,
  openExpansion,
  openFrame,
  type QuoteFrame,
  type Scanner,
} from "./scanner.js";
import { OPENER } from "./structure-index.js";

/**
 * The steps of the structure scan inside quotes, backquotes, `${…}`, `$((…))` and comments
 * (POSIX 2.2 and 2.6). Each reads one character, one escape, or one opener or close.
 */

const BACKSLASH = "\\";
const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';
const BACKTICK = "`";
const PARAM_CLOSE = "}";
const PAREN_OPEN = "(";
const PAREN_CLOSE = ")";
const LINE_BREAK = "\n";
const ESCAPE_WIDTH = 2;

/** Skips a backslash and the character it escapes, within the scan. */
function skipEscape(scanner: Scanner): void {
  scanner.pos = Math.min(scanner.pos + ESCAPE_WIDTH, scanner.end);
}

/** In double quotes: the closing quote, an escape, or an expansion. */
function doubleQuotedStep(scanner: Scanner): void {
  const char = scanner.text[scanner.pos];
  if (char === DOUBLE_QUOTE) {
    closeFrame(scanner, 1);
  } else if (char === BACKSLASH) {
    skipEscape(scanner);
  } else if (!openExpansion(scanner)) {
    scanner.pos++;
  }
}

/** In `${…}`: the closing brace, a quote, an escape, or an expansion. */
function parameterStep(scanner: Scanner): void {
  const { text, pos } = scanner;
  const char = text[pos];
  if (char === PARAM_CLOSE) {
    closeFrame(scanner, 1);
  } else if (char === BACKSLASH) {
    skipEscape(scanner);
  } else if (char === SINGLE_QUOTE) {
    openFrame(scanner, { type: "single", opener: pos }, OPENER.SINGLE_QUOTE, 1);
  } else if (char === DOUBLE_QUOTE) {
    openFrame(scanner, { type: "double", opener: pos }, OPENER.DOUBLE_QUOTE, 1);
  } else if (!openExpansion(scanner)) {
    scanner.pos++;
  }
}

/**
 * At a `)` of `$((…))` with no parenthesis of its own open: `))` closes it, while a `)` and
 * another character show that it was `$(` and a subshell (`$((cd a); b)`), as bash reads it.
 * The text read so far stays read as arithmetic; the rest is read as commands.
 */
function closeArithmetic(scanner: Scanner, frame: ArithFrame): void {
  if (scanner.text[scanner.pos + 1] === PAREN_CLOSE && scanner.pos + 1 < scanner.end) {
    closeFrame(scanner, ESCAPE_WIDTH);
    return;
  }
  const { index, stack } = scanner;
  index.rekind(frame.opener, OPENER.SUBST);
  index.record(frame.opener + 1, OPENER.SUBSHELL);
  index.close(frame.opener + 1, scanner.pos + 1);
  // After the subshell's `)` the substitution is between words, past its command's start.
  const substitution = codeFrame(frame.opener, true);
  substitution.isCommandStart = false;
  stack[stack.length - 1] = substitution;
  scanner.pos++;
}

/** In `$((…))`: parentheses, quotes, escapes and expansions. */
function arithmeticStep(scanner: Scanner, frame: ArithFrame): void {
  const { text, pos } = scanner;
  const char = text[pos];
  if (char === PAREN_OPEN) {
    frame.depth++;
    scanner.pos++;
  } else if (char === PAREN_CLOSE) {
    if (frame.depth === 0) {
      closeArithmetic(scanner, frame);
    } else {
      frame.depth--;
      scanner.pos++;
    }
  } else if (char === BACKSLASH) {
    skipEscape(scanner);
  } else if (char === DOUBLE_QUOTE) {
    openFrame(scanner, { type: "double", opener: pos }, OPENER.DOUBLE_QUOTE, 1);
  } else if (!openExpansion(scanner)) {
    scanner.pos++;
  }
}

/** One step inside a frame read up to one closing character. */
export function quotedStep(scanner: Scanner, frame: QuoteFrame | ArithFrame): void {
  if (frame.type === "double") {
    doubleQuotedStep(scanner);
  } else if (frame.type === "param") {
    parameterStep(scanner);
  } else if (frame.type === "arith") {
    arithmeticStep(scanner, frame);
  } else if (frame.type === "single") {
    closingStep(scanner, SINGLE_QUOTE, false);
  } else if (frame.type === "comment") {
    commentStep(scanner);
  } else {
    closingStep(scanner, frame.type === "ansi" ? SINGLE_QUOTE : BACKTICK, true);
  }
}

/** In a comment: the line break ends it and is read by the frame around it. */
function commentStep(scanner: Scanner): void {
  if (scanner.text[scanner.pos] === LINE_BREAK) {
    closeFrame(scanner, 0);
  } else {
    scanner.pos++;
  }
}

/**
 * In single quotes, `$'…'` or backquotes: `close` closes; in the last two a backslash escapes
 * the next character (`hasEscapes`), while in single quotes it is text.
 */
function closingStep(scanner: Scanner, close: string, hasEscapes: boolean): void {
  const char = scanner.text[scanner.pos];
  if (char === BACKSLASH && hasEscapes) {
    skipEscape(scanner);
  } else if (char === close) {
    closeFrame(scanner, 1);
  } else {
    scanner.pos++;
  }
}
