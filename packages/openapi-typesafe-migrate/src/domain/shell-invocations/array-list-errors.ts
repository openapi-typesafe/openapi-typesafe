import { type LexedScript, nestedTokens } from "../shell-lexer/shell-lexer.js";
import type { LexedWord, ShellToken } from "../shell-lexer/word-parts.js";
import type { Unread } from "../shell-parser/shell-ast.js";

/**
 * An operator in the list of an array assignment (`A=(x && y`, `A=(x | y`, `A=(x <<EOF`) is a
 * syntax error that bash 5 reports and then reads past: it drops the lines up to the end of the
 * line that holds the operator (the here-documents of that line too) and runs the next lines
 * as a script. Every other syntax error stops bash: it runs nothing after it.
 */

const LINE_BREAK = "\n";
const ARRAY_LIST = "array-list";

/** The first operator in the array list of `word`, past line breaks, if the word has one. */
function listOperatorEnd(lexed: LexedScript, word: LexedWord): number | undefined {
  for (const part of word.parts) {
    if (part.kind === ARRAY_LIST) {
      const operator = nestedTokens(lexed, part).find(
        (token) => token.kind === "operator" && token.operator !== LINE_BREAK,
      );
      return operator?.span.end;
    }
  }
  return undefined;
}

/**
 * Where bash reads on after the syntax error of `unread`: the start of the line after the one
 * that holds the first operator of the array list it stopped at. Undefined when bash stops
 * there: another syntax error, a list without an operator (it runs to the end of the text), or
 * an operator on the last line.
 */
export function readOnAfter(text: string, lexed: LexedScript, unread: Unread): number | undefined {
  const word = lexed.tokens.find(
    (token: ShellToken): token is LexedWord =>
      token.kind === "word" && token.span.start === unread.malformedAt,
  );
  const operatorEnd = word === undefined ? undefined : listOperatorEnd(lexed, word);
  const lineEnd = operatorEnd === undefined ? -1 : text.indexOf(LINE_BREAK, operatorEnd);
  return lineEnd === -1 || lineEnd + 1 >= unread.span.end ? undefined : lineEnd + 1;
}
