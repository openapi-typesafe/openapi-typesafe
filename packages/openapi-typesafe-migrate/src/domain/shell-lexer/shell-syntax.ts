/**
 * The shell's character classes and small grammars that both passes of the lexer use (POSIX 2.2,
 * 2.3, 2.5, 2.7.4), defined once: blanks and line ends, operators, line continuations, names,
 * and the delimiter of a here-document.
 *
 * Line ends: a CR LF is a line break in every dialect, so files written on Windows read the same;
 * a lone CR is a plain character, as bash reads it (ADR-048).
 */

export const BACKSLASH = "\\";
export const LINE_BREAK = "\n";
export const CARRIAGE_RETURN = "\r";
export const DOLLAR = "$";
export const SINGLE_QUOTE = "'";
export const DOUBLE_QUOTE = '"';
export const BACKTICK = "`";
export const PAREN_OPEN = "(";
export const PAREN_CLOSE = ")";
const QUOTES: ReadonlySet<string> = new Set([SINGLE_QUOTE, DOUBLE_QUOTE]);
/** Inside double quotes a backslash escapes only these characters (POSIX 2.2.3). */
export const DOUBLE_QUOTE_ESCAPES: ReadonlySet<string> = new Set([
  DOLLAR,
  BACKTICK,
  DOUBLE_QUOTE,
  BACKSLASH,
  LINE_BREAK,
]);
/** In the body of an unquoted here-document, a backslash escapes only these (POSIX 2.7.4). */
export const HEREDOC_ESCAPES: ReadonlySet<string> = new Set([
  DOLLAR,
  BACKTICK,
  BACKSLASH,
  LINE_BREAK,
]);

/** The redirection that reads a file, or a process substitution, as the command's input. */
export const INPUT_REDIRECT = "<";
/** The redirection that gives a word as the command's input (`<<<`). */
export const HERE_STRING = "<<<";

/** Operators, the longer before the shorter that they start with (POSIX 2.10.1, and bash's). */
export const OPERATORS: readonly string[] = [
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
export const OPERATOR_STARTS: ReadonlySet<string> = new Set(
  OPERATORS.map((operator) => operator.charAt(0)),
);

/** Whether the character at `pos` is a blank: a space, a tab, or the CR of a CR LF. */
export function isBlankAt(text: string, pos: number): boolean {
  const char = text[pos];
  return (
    char === " " || char === "\t" || (char === CARRIAGE_RETURN && text[pos + 1] === LINE_BREAK)
  );
}

/** The width of a line continuation at `pos` (`\` LF or `\` CR LF), or 0 for none. */
export function continuationWidth(text: string, pos: number): number {
  if (text[pos] !== BACKSLASH) {
    return 0;
  }
  if (text[pos + 1] === LINE_BREAK) {
    return 2;
  }
  return text[pos + 1] === CARRIAGE_RETURN && text[pos + 2] === LINE_BREAK ? 3 : 0;
}

/** A word's text with its line continuations taken out, as the shell reads a reserved word. */
export function withoutContinuations(word: string): string {
  let text = "";
  for (let index = 0; index < word.length; index++) {
    const width = continuationWidth(word, index);
    if (width > 0) {
      index += width - 1;
    } else {
      text += word[index];
    }
  }
  return text;
}

export const isNameStart = (char: string): boolean => /[A-Za-z_]/.test(char);
export const isNameChar = (char: string): boolean => /\w/.test(char);
/** Parameters of one character (POSIX 2.5.2) and positional ones of one digit. */
const SPECIAL_PARAMETERS_RE = /[@*#?$!\-0-9]/;

/** The end of a parameter written without braces at `start` (a `$`), or undefined. */
export function simpleParameterEnd(text: string, start: number, limit: number): number | undefined {
  const first = text[start + 1] ?? "";
  if (start + 1 >= limit) {
    return undefined;
  }
  if (!isNameStart(first)) {
    return SPECIAL_PARAMETERS_RE.test(first) ? start + 2 : undefined;
  }
  let end = start + 2;
  while (end < limit && isNameChar(text[end] as string)) {
    end++;
  }
  return end;
}

/**
 * The delimiter that a delimiter word gives: the word with its quotes, backslashes and line
 * continuations taken off (`'EOF'`, `"EOF"`, `\EOF`, `EO\` LF `F` all give `EOF`); its quotes
 * only turn off expansion in the body.
 */
export function delimiterOf(word: string): string {
  const joined = withoutContinuations(word);
  let delimiter = "";
  for (let index = 0; index < joined.length; index++) {
    const char = joined[index] as string;
    if (char === BACKSLASH && index + 1 < joined.length) {
      index++;
      delimiter += joined[index];
    } else if (!QUOTES.has(char)) {
      delimiter += char;
    }
  }
  return delimiter;
}
