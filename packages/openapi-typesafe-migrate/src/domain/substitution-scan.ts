/**
 * Where a command substitution of shell text ends (POSIX 2.6.3), with the quotes, escapes and
 * substitutions nested inside it skipped whole. The scan keeps its nesting on a stack of its
 * own, not on the call stack: substitutions and double quotes nested in one another
 * (`"$("$(…)")"`) a few thousand deep would otherwise overflow it, and a file could stop the
 * whole migration.
 */

export const BACKSLASH = "\\";
/** `$(…)`: a command substitution; `` `…` `` is its older form. */
export const SUBSTITUTION_OPEN = "$(";
export const BACKTICK = "`";
export const ARITHMETIC_OPEN = "$((";
export const NESTING_OPEN = "(";
export const NESTING_CLOSE = ")";
const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';

/** Where a command substitution ends, and whether a close ends it or the end of the text. */
export interface SubstitutionScan {
  readonly end: number;
  readonly isClosed: boolean;
}

/** What the scan is inside of: a substitution or a parenthesis in one, or double quotes. */
type Nesting = "code" | "double-quoted";

/** The backquoted substitution at `start`, to after its closing backquote. */
function backquotedScan(text: string, start: number): SubstitutionScan {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === BACKSLASH) {
      index++;
    } else if (text[index] === BACKTICK) {
      return { end: index + 1, isClosed: true };
    }
  }
  return { end: text.length, isClosed: false };
}

/** The end of the single-quoted string at `start`, or the end of the text. */
function singleQuotedEnd(text: string, start: number): number {
  const close = text.indexOf(SINGLE_QUOTE, start + 1);
  return close === -1 ? text.length : close + 1;
}

const isSubstitutionAt = (text: string, index: number): boolean =>
  text.startsWith(SUBSTITUTION_OPEN, index) && !text.startsWith(ARITHMETIC_OPEN, index);

/** One step in code: where the scan goes on, opening or closing a nesting on the stack. */
function codeStep(text: string, index: number, stack: Nesting[]): number {
  const char = text[index];
  if (char === NESTING_OPEN || char === DOUBLE_QUOTE) {
    stack.push(char === NESTING_OPEN ? "code" : "double-quoted");
    return index + 1;
  }
  if (char === NESTING_CLOSE) {
    stack.pop();
    return index + 1;
  }
  if (char === SINGLE_QUOTE) {
    return singleQuotedEnd(text, index);
  }
  if (char === BACKTICK) {
    return backquotedScan(text, index).end;
  }
  return index + (char === BACKSLASH ? 2 : 1);
}

/** One step in double quotes, where only a substitution or the closing quote nests. */
function quotedStep(text: string, index: number, stack: Nesting[]): number {
  const char = text[index];
  if (char === DOUBLE_QUOTE) {
    stack.pop();
    return index + 1;
  }
  if (isSubstitutionAt(text, index)) {
    stack.push("code");
    return index + SUBSTITUTION_OPEN.length;
  }
  if (char === BACKTICK) {
    return backquotedScan(text, index).end;
  }
  return index + (char === BACKSLASH ? 2 : 1);
}

/** Where the nesting on `stack` closes, scanning from `from`, or undefined at the text's end. */
function nestedEnd(text: string, from: number, stack: Nesting[]): number | undefined {
  for (let index = from; index < text.length; ) {
    const step = stack.at(-1) === "double-quoted" ? quotedStep : codeStep;
    index = step(text, index, stack);
    if (stack.length === 0) {
      return index;
    }
  }
  return undefined;
}

/**
 * The command substitution at `start` (`$(…)` or `` `…` ``), to after its close, or undefined
 * for none there. One that nothing closes runs to the end of the text, as an unclosed quote
 * does: the shell reports it and runs none of it, and each text is read once.
 */
export function substitutionScan(text: string, start: number): SubstitutionScan | undefined {
  if (text[start] === BACKTICK) {
    return backquotedScan(text, start);
  }
  if (!isSubstitutionAt(text, start)) {
    return undefined;
  }
  const end = nestedEnd(text, start + SUBSTITUTION_OPEN.length, ["code"]);
  return end === undefined ? { end: text.length, isClosed: false } : { end, isClosed: true };
}

/** The end of the command substitution at `start` (`substitutionScan`), or undefined. */
export const substitutionEnd = (text: string, start: number): number | undefined =>
  substitutionScan(text, start)?.end;

/**
 * The end of the arithmetic expansion at `start` (`$((…))`, the old `$[…]`), or undefined for
 * none. One that nothing closes runs to the end of the text.
 */
export function arithmeticEnd(text: string, start: number): number | undefined {
  if (text.startsWith(ARITHMETIC_OPEN, start)) {
    return nestedEnd(text, start + SUBSTITUTION_OPEN.length, ["code"]) ?? text.length;
  }
  if (!text.startsWith(OLD_ARITHMETIC_OPEN, start)) {
    return undefined;
  }
  return oldArithmeticClose(text, start) ?? text.length;
}

/**
 * The index after the `]` that closes the old arithmetic `$[` at `start`, or undefined when the
 * text closes none: a word of `$[ x ]` split at its blanks (bash reads it whole).
 */
export function oldArithmeticClose(text: string, start: number): number | undefined {
  let depth = 0;
  for (let index = start + 1; index < text.length; index++) {
    depth += text[index] === BRACKET_OPEN ? 1 : text[index] === BRACKET_CLOSE ? -1 : 0;
    if (depth === 0) {
      return index + 1;
    }
  }
  return undefined;
}

export const OLD_ARITHMETIC_OPEN = "$[";
const BRACKET_OPEN = "[";
const BRACKET_CLOSE = "]";

/** The end of the process substitution at `start` (`<(…)`, `>(…)`), or undefined for none. */
export function processSubstitutionEnd(text: string, start: number): number | undefined {
  const isProcess = PROCESS_OPENERS.has(text[start] ?? "") && text[start + 1] === PAREN_OPEN;
  return isProcess ? (nestedEnd(text, start + 2, ["code"]) ?? text.length) : undefined;
}

const PROCESS_OPENERS: ReadonlySet<string> = new Set(["<", ">"]);
const PAREN_OPEN = "(";

/** The end of a quoted string or an escape at `index`, or undefined for another character. */
export function quotedOrEscapedEnd(text: string, index: number): number | undefined {
  const char = text[index];
  if (char === SINGLE_QUOTE) {
    return singleQuotedEnd(text, index);
  }
  if (char === DOUBLE_QUOTE) {
    return nestedEnd(text, index + 1, ["double-quoted"]) ?? text.length;
  }
  return char === BACKSLASH ? index + 2 : undefined;
}
