/**
 * The bodies of here-documents (POSIX 2.7.4) for the structure scan: after the line break that
 * ends the line of their operators, each body runs to its delimiter line. A body is data, so a
 * quote or a `)` in it opens or closes nothing.
 */

/** A here-document whose body starts after the next line break. */
export interface PendingHeredoc {
  readonly delimiter: string;
  /** `<<-`: leading tabs of each body line, the delimiter line too, are not part of it. */
  readonly isTabStripped: boolean;
}

const LINE_BREAK = "\n";
const CARRIAGE_RETURN = "\r";
const TAB = "\t";
const BACKSLASH = "\\";
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);

/**
 * The delimiter that a delimiter word gives: the word with its quotes and backslashes taken
 * off (`'EOF'`, `"EOF"`, `\EOF` all give `EOF`); its quotes only turn off expansion in the body.
 */
export function delimiterOf(word: string): string {
  let delimiter = "";
  for (let index = 0; index < word.length; index++) {
    const char = word[index] as string;
    if (char === BACKSLASH && index + 1 < word.length) {
      index++;
      delimiter += word[index];
    } else if (!QUOTES.has(char)) {
      delimiter += char;
    }
  }
  return delimiter;
}

/** Whether the line from `start` to `end` is the delimiter line of `heredoc`. */
function isDelimiterLine(text: string, start: number, end: number, heredoc: PendingHeredoc) {
  let first = start;
  while (heredoc.isTabStripped && first < end && text[first] === TAB) {
    first++;
  }
  const last = end > first && text[end - 1] === CARRIAGE_RETURN ? end - 1 : end;
  return last - first === heredoc.delimiter.length && text.startsWith(heredoc.delimiter, first);
}

/**
 * Where the line from `start` ends, at its line break or at `limit`. A loop and not `indexOf`:
 * a search would read past `limit` to the next line break of the whole text.
 */
function lineEndOf(text: string, start: number, limit: number): number {
  let end = start;
  while (end < limit && text[end] !== LINE_BREAK) {
    end++;
  }
  return end;
}

/**
 * Where the bodies of `pending` end, read one after another from `start` up to `limit`: after
 * the last delimiter line, and whether every body found its delimiter line (one that does not
 * runs to `limit`, as the shell reads it).
 */
export function bodiesEnd(
  text: string,
  start: number,
  limit: number,
  pending: readonly PendingHeredoc[],
): { readonly end: number; readonly isClosed: boolean } {
  let lineStart = start;
  for (const heredoc of pending) {
    let isFound = false;
    while (!isFound && lineStart < limit) {
      const lineEnd = lineEndOf(text, lineStart, limit);
      isFound = isDelimiterLine(text, lineStart, lineEnd, heredoc);
      lineStart = Math.min(lineEnd + 1, limit);
    }
    if (!isFound) {
      return { end: limit, isClosed: false };
    }
  }
  return { end: lineStart, isClosed: true };
}
